"""Store and resolve Web-managed knowledge-base agent configurations."""

from dataclasses import dataclass, field
from typing import Annotated, Any
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import select, update

from a2e.db.models import AdapterSettings
from a2e.server.encryption import EncryptionService
from a2e.server.model_profiles import Decrypt, HttpCredential, Name
from a2e.server.types import DbSessionFactory

AdapterId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$")]
KnowledgeBaseId = Annotated[int, Field(gt=0, le=2**53 - 1)]


class AdapterInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)

    label: Name
    knowledge_base_ids: list[KnowledgeBaseId] = Field(min_length=1, max_length=100)
    enabled: bool = True

    @field_validator("knowledge_base_ids")
    @classmethod
    def unique_ids(cls, ids: list[int]) -> list[int]:
        if len(ids) != len(set(ids)):
            raise ValueError("知识库 ID 不能重复。")
        return ids

    def settings(self) -> dict[str, Any]:
        return self.model_dump(include={"label", "knowledge_base_ids", "enabled"})


class AdapterCreate(AdapterInput):
    access_token: HttpCredential


class AdapterEdit(AdapterInput):
    version: int = Field(gt=0)
    access_token: HttpCredential | None = None


@dataclass(frozen=True)
class ResolvedAdapter:
    label: str
    version: int
    knowledge_base_ids: tuple[int, ...]
    access_token: str = field(repr=False)

    def run_input(self) -> dict[str, Any]:
        return {
            "knowledge_base_ids": self.knowledge_base_ids,
            "access_token": self.access_token,
        }


def _view(row: AdapterSettings, *, management: bool) -> dict[str, Any]:
    result = {"id": row.id, "label": row.label, "enabled": row.enabled}
    if management:
        result.update(version=row.version, knowledge_base_ids=row.knowledge_base_ids)
    return result


def _read_token(ciphertext: bytes, decrypt: Decrypt) -> str:
    try:
        return decrypt(ciphertext).decode("ascii")
    except ValueError:
        raise HTTPException(422, "适配器的访问令牌无法解密，请在系统设置中重新填写。") from None


async def list_adapters(db: DbSessionFactory, *, management: bool) -> list[dict[str, Any]]:
    # Rows from the server registration era contain display settings only.
    query = (
        select(AdapterSettings)
        .where(AdapterSettings.encrypted_access_token.is_not(None))
        .order_by(AdapterSettings.label, AdapterSettings.id)
    )
    if not management:
        query = query.where(AdapterSettings.enabled.is_(True))
    async with db() as session:
        return [_view(row, management=management) for row in await session.scalars(query)]


async def create_adapter(
    db: DbSessionFactory, body: AdapterCreate, storage: EncryptionService,
) -> dict[str, Any]:
    row = AdapterSettings(
        id=uuid4().hex, version=1, **body.settings(),
        encrypted_access_token=storage.encrypt(body.access_token.get_secret_value().encode("ascii")),
    )
    async with db() as session:
        session.add(row)
        return _view(row, management=True)


async def edit_adapter(
    db: DbSessionFactory, adapter_id: str, body: AdapterEdit, storage: EncryptionService,
) -> dict[str, Any]:
    changes = body.settings()
    if body.access_token is not None:
        changes["encrypted_access_token"] = storage.encrypt(
            body.access_token.get_secret_value().encode("ascii"),
        )
    statement = (
        update(AdapterSettings)
        .where(
            AdapterSettings.id == adapter_id,
            AdapterSettings.version == body.version,
            AdapterSettings.encrypted_access_token.is_not(None),
        )
        .values(**changes, version=body.version + 1)
        .returning(AdapterSettings)
    )
    async with db() as session:
        row = await session.scalar(statement)
        if row is None:
            raise HTTPException(409, "配置不存在或版本已变更，请刷新后重试。")
        if row.enabled:
            assert row.encrypted_access_token is not None
            _read_token(row.encrypted_access_token, storage.decrypt)
        return _view(row, management=True)


async def resolve_adapter(
    db: DbSessionFactory, adapter_id: str, *, decrypt: Decrypt | None,
) -> ResolvedAdapter:
    if decrypt is None:
        raise HTTPException(503, "请在服务端配置 A2E_SECRET 并重启，再运行外部智能体。")
    async with db() as session:
        row = await session.get(AdapterSettings, adapter_id)
        if (
            not row
            or not row.enabled
            or not row.encrypted_access_token
            or not row.knowledge_base_ids
        ):
            raise HTTPException(422, "所选适配器不存在或已停用。")
        return ResolvedAdapter(
            label=row.label, version=row.version, knowledge_base_ids=tuple(row.knowledge_base_ids),
            access_token=_read_token(row.encrypted_access_token, decrypt),
        )
