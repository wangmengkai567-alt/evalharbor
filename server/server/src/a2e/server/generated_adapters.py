"""Store agent interfaces and pin the published dataset used by each agent."""

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import HTTPException, Request
from pydantic import Field, StringConstraints, field_validator
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from strawberry.relay import GlobalID

from a2e.db.models import AdapterSettings, Dataset, DatasetVersion
from a2e.server.agent_projects import AgentProject, StrictModel
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import (
    can_manage_workspace,
    is_admin,
    require_admin,
    require_workspace_remote_url,
)
from a2e.server.model_profiles import (
    HttpCredential,
    Name,
    can_access_managed_credentials,
    is_direct_local_request,
    managed_credential_storage,
)

AdapterId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$")]
KnowledgeBaseId = Annotated[int, Field(gt=0, le=2**53 - 1)]
PathText = Annotated[str, Field(min_length=1, max_length=1024, pattern=r"^[^\x00-\x1f]+$")]


class KnowledgeBaseConnection(StrictModel):
    kind: Literal["knowledge_base"]
    knowledge_base_ids: list[KnowledgeBaseId] = Field(min_length=1, max_length=100)

    @field_validator("knowledge_base_ids")
    @classmethod
    def unique_ids(cls, ids: list[int]) -> list[int]:
        if len(ids) != len(set(ids)):
            raise ValueError("知识库 ID 不能重复。")
        return ids


class HttpConnection(StrictModel):
    kind: Literal["http"]
    url: PathText

    @field_validator("url")
    @classmethod
    def valid_url(cls, value: str) -> str:
        url = urlsplit(value)
        if (
            url.scheme not in {"http", "https"} or not url.hostname or url.username is not None
            or url.port == 0 or any(c.isspace() or c in "?#\\" for c in value)
        ):
            raise ValueError("请输入不含凭据、查询参数的 HTTP 或 HTTPS 地址。")
        return value


class LocalConnection(StrictModel):
    workdir: PathText


class PythonConnection(LocalConnection):
    kind: Literal["python"]
    script: PathText
    function: Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,79}$")]


class CommandConnection(LocalConnection):
    kind: Literal["command"]
    argv: list[PathText] = Field(min_length=1, max_length=30)


Connection = Annotated[
    KnowledgeBaseConnection | HttpConnection | PythonConnection | CommandConnection,
    Field(discriminator="kind"),
]


class AdapterInput(StrictModel):
    label: Name
    enabled: bool = True
    project: AgentProject
    connection: Connection
    access_token: HttpCredential | None = None


class AdapterChoice(StrictModel):
    id: AdapterId
    version: int = Field(gt=0)


class AdapterEdit(AdapterInput):
    version: int = Field(gt=0)


class DatasetAssignment(StrictModel):
    version: int = Field(gt=0)
    dataset_id: str
    version_id: str


@dataclass(frozen=True)
class ResolvedAdapter:
    label: str
    version: int
    dataset_version_id: int | None
    connection: dict[str, Any] = field(repr=False)
    access_token: str | None = field(repr=False)

    def run_input(self) -> dict[str, Any]:
        return {**self.connection, "access_token": self.access_token}


def require_adapter_management(request: Request) -> None:
    if not can_access_managed_credentials(request) or not can_manage_workspace(request):
        raise HTTPException(403, "当前账号不能维护智能体和测试集。")


def local_agent_root(request: Request) -> Path | None:
    if getattr(request.state, "personal_workspace", False) or not is_direct_local_request(request):
        return None
    if configured := os.environ.get("A2E_LOCAL_AGENT_ROOT"):
        root = Path(configured)
        if root.is_absolute() and root.is_dir():
            return root.resolve()
    return None


def _local_connection(config: dict[str, Any], request: Request) -> dict[str, Any]:
    root = local_agent_root(request)
    if root is None:
        raise HTTPException(403, "本地智能体仅允许本机直连，并需配置 A2E_LOCAL_AGENT_ROOT。")
    workdir = (root / config["workdir"]).resolve()
    if not workdir.is_relative_to(root) or not workdir.is_dir():
        raise HTTPException(422, "智能体项目目录必须位于已允许的本地目录中。")
    config = {**config, "workdir": str(workdir)}
    if config["kind"] == "python":
        script = (workdir / config["script"]).resolve()
        if (
            not script.is_relative_to(workdir) or script.suffix.lower() != ".py"
            or not script.is_file()
        ):
            raise HTTPException(422, "请选择智能体项目目录内的 Python 文件。")
        config["script"] = str(script)
    else:
        command, *args = config["argv"]
        executable = (
            workdir / command if "/" in command or "\\" in command else shutil.which(command)
        )
        if executable is None or not Path(executable).is_file():
            raise HTTPException(422, "找不到启动命令，请填写可执行文件路径或已安装的命令名。")
        executable = Path(executable).resolve()
        if executable.suffix.lower() in {".bat", ".cmd"}:
            raise HTTPException(422, "请选择可执行程序，并将启动参数逐行填写。")
        config["argv"] = [str(executable), *args]
    return config


def _view(
    row: AdapterSettings, dataset: int | None, name: str | None, *, management: bool,
) -> dict[str, Any]:
    assert row.connection is not None
    result: dict[str, Any] = {
        "id": row.id, "label": row.label, "enabled": row.enabled, "version": row.version,
        "project": row.project, "kind": row.connection["kind"],
        "dataset": {
            "dataset_id": str(GlobalID("Dataset", str(dataset))),
            "version_id": str(GlobalID("DatasetVersion", str(row.dataset_version_id))),
            "name": name,
        } if dataset is not None else None,
    }
    if management:
        result.update(connection=row.connection, has_token=row.encrypted_access_token is not None)
    return result


def _read_token(request: Request, ciphertext: bytes) -> str:
    storage = managed_credential_storage(request)
    if storage is None:
        raise HTTPException(503, "请在服务端配置 A2E_SECRET 并重启，再使用此访问令牌。")
    try:
        return storage.decrypt(ciphertext).decode("ascii")
    except ValueError:
        raise HTTPException(422, "访问令牌无法解密，请在智能体设置中重新填写。") from None


def _admin_view():
    return (
        select(AdapterSettings, Dataset.id, Dataset.name)
        .outerjoin(DatasetVersion, DatasetVersion.id == AdapterSettings.dataset_version_id)
        .outerjoin(Dataset, Dataset.id == DatasetVersion.dataset_id)
        .where(AdapterSettings.connection.is_not(None))
    )


async def list_adapters(
    request: Request, *, management: bool, workspace: bool = False,
) -> list[dict[str, Any]]:
    query = _admin_view().order_by(AdapterSettings.label, AdapterSettings.id)
    if not management:
        query = query.where(AdapterSettings.enabled.is_(True))
        if not can_manage_workspace(request):
            query = query.where(AdapterSettings.connection["kind"].as_string() != "knowledge_base")
        if not is_admin(request) or local_agent_root(request) is None:
            query = query.where(
                AdapterSettings.connection["kind"].as_string().not_in(("python", "command"))
            )
        if managed_credential_storage(request) is None:
            query = query.where(AdapterSettings.encrypted_access_token.is_(None))
    async with request.app.state.db() as session:
        rows = await session.execute(query)
        if workspace:
            return [_view(row, dataset, name, management=management) for row, dataset, name in rows]
        return [{"id": row.id, "label": row.label, "enabled": row.enabled} for row, _, _ in rows]


async def _saved_agent(session: AsyncSession, adapter_id: str) -> dict[str, Any]:
    row, dataset, name = (await session.execute(
        _admin_view().where(AdapterSettings.id == adapter_id)
    )).one()
    return _view(row, dataset, name, management=True)


async def save_adapter(
    request: Request, body: AdapterInput, *, existing: AdapterChoice | None = None,
) -> dict[str, Any]:
    require_adapter_management(request)
    if isinstance(body.connection, HttpConnection):
        require_workspace_remote_url(request, body.connection.url)
    config = body.connection.model_dump()
    if isinstance(body.connection, LocalConnection):
        _local_connection(config, request)
        if body.access_token is not None:
            raise HTTPException(422, "本地智能体的连接方式无需填写访问令牌。")
    changed_token = "access_token" in body.model_fields_set
    ciphertext = None
    if body.access_token is not None:
        storage = managed_credential_storage(request)
        if storage is None:
            raise HTTPException(503, "请先配置 A2E_SECRET，再保存访问令牌。")
        ciphertext = storage.encrypt(body.access_token.get_secret_value().encode("ascii"))
    fields = {
        "label": body.label, "enabled": body.enabled, "connection": config,
        "project": body.project.model_dump(),
    }
    async with request.app.state.db() as session:
        if existing is None:
            if isinstance(body.connection, KnowledgeBaseConnection) and ciphertext is None:
                raise HTTPException(422, "知识库智能体需要填写访问令牌。")
            row = AdapterSettings(
                id=uuid4().hex, version=1, encrypted_access_token=ciphertext, **fields,
            )
            session.add(row)
            await session.flush()
        else:
            row = await require_current_adapter(session, existing)
            assert row.connection is not None
            if row.connection["kind"] != config["kind"]:
                raise HTTPException(422, "接入方式变更时，请添加新的智能体配置。")
            if ciphertext is None and not changed_token and row.encrypted_access_token:
                if isinstance(body.connection, HttpConnection) and row.connection != config:
                    raise HTTPException(422, "修改接口地址时，请重新填写或清除旧令牌。")
                ciphertext = row.encrypted_access_token
                if body.enabled:
                    _read_token(request, ciphertext)
            if isinstance(body.connection, KnowledgeBaseConnection) and ciphertext is None:
                raise HTTPException(422, "知识库智能体需要填写访问令牌。")
            await _update_current(
                session, existing, **fields, version=existing.version + 1,
                encrypted_access_token=ciphertext,
            )
        return await _saved_agent(session, row.id)


async def require_current_adapter(session: AsyncSession, choice: AdapterChoice) -> AdapterSettings:
    row = await session.get(AdapterSettings, choice.id)
    if not row or row.connection is None or row.version != choice.version:
        raise HTTPException(409, "智能体配置已变更，请刷新后重试。")
    return row


async def _update_current(session: AsyncSession, choice: AdapterChoice, **fields: Any) -> None:
    result = await session.scalar(
        update(AdapterSettings)
        .where(AdapterSettings.id == choice.id, AdapterSettings.version == choice.version)
        .values(**fields)
        .returning(AdapterSettings.id)
    )
    if result is None:
        raise HTTPException(409, "智能体配置已变更，请刷新后重试。")


async def bind_dataset(session: AsyncSession, choice: AdapterChoice, version_id: int) -> None:
    await _update_current(session, choice, dataset_version_id=version_id)


async def assign_dataset(
    request: Request, adapter_id: str, body: DatasetAssignment,
) -> dict[str, Any]:
    require_adapter_management(request)
    try:
        dataset_id = from_global_id_with_expected_type(GlobalID.from_id(body.dataset_id), "Dataset")
        version_id = from_global_id_with_expected_type(
            GlobalID.from_id(body.version_id), "DatasetVersion",
        )
    except ValueError:
        raise HTTPException(422, "测试集或版本编号无效。") from None
    async with request.app.state.db() as session:
        version = await session.scalar(
            select(DatasetVersion.id)
            .join(Dataset, Dataset.id == DatasetVersion.dataset_id)
            .where(
                DatasetVersion.id == version_id, Dataset.id == dataset_id,
                Dataset.metadata_["source"].as_string() == "generated",
            )
        )
        if version is None:
            raise HTTPException(404, "该版本不属于所选自建测试集。")
        await bind_dataset(session, AdapterChoice(id=adapter_id, version=body.version), version)
        return await _saved_agent(session, adapter_id)


async def resolve_adapter(request: Request, adapter_id: str) -> ResolvedAdapter:
    if not can_access_managed_credentials(request):
        raise HTTPException(403, "请从本机直连或登录后运行智能体评测。")
    async with request.app.state.db() as session:
        row = await session.get(AdapterSettings, adapter_id)
        if not row or not row.enabled or row.connection is None:
            raise HTTPException(422, "所选智能体不存在或已停用。")
        config = row.connection
        if config["kind"] == "knowledge_base" and not can_manage_workspace(request):
            raise HTTPException(403, "请在个人工作区使用自己的知识库访问令牌。")
        if config["kind"] in {"command", "python"}:
            require_admin(request)
            config = _local_connection(config, request)
        token = (
            _read_token(request, row.encrypted_access_token) if row.encrypted_access_token else None
        )
        return ResolvedAdapter(row.label, row.version, row.dataset_version_id, config, token)
