"""Routes for submitting and tracking benchmark experiments."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Coroutine
from hashlib import sha256
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from sqlalchemy import select, update
from strawberry.relay import GlobalID

from a2e.auth import A2E_ACCESS_TOKEN_COOKIE_NAME
from a2e.config import get_working_dir
from a2e.db.models import (
    BenchmarkRunJob,
    Dataset,
    DatasetVersion,
    ExtensionJob,
    WebModelProfile,
)
from a2e.server import job_management as jobs
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import can_manage_workspace, is_not_locked
from a2e.server.bearer_auth import A2EUser
from a2e.server.benchmark_capabilities import capabilities, load_registry, validate_combination
from a2e.server.benchmark_commands import (
    ExperimentCommand,
    ExperimentRunRequest,
    GeneratedRunRequest,
    RunRequest,
    benchmark_command,
    generated_command,
    invalid,
)
from a2e.server.benchmark_outcomes import experiment_outcome
from a2e.server.benchmark_process import RunnerError, generated_run_settings
from a2e.server.benchmark_runs import (
    get_benchmark_job,
    recent_benchmark_jobs,
    register_job,
    serialize_job,
)
from a2e.server.encryption import EncryptionService
from a2e.server.experiments.utils import experiment_key
from a2e.server.extension_jobs import check_confirmation, latest
from a2e.server.extension_plans import EvaluationRequest, automatic_preview, prepare, runtime
from a2e.server.generated_adapters import (
    AdapterChoice,
    AdapterEdit,
    AdapterId,
    AdapterInput,
    DatasetAssignment,
    assign_dataset,
    list_adapters,
    local_agent_root,
    resolve_adapter,
    save_adapter,
)
from a2e.server.job_replay import RetryRequest, bind_replay, original, scope_for
from a2e.server.model_profiles import (
    PROFILE_PURPOSES,
    ProfileAccess,
    ProfileCreate,
    ProfileEdit,
    ProfileStatus,
    benchmark_model_ready,
    can_access_managed_credentials,
    check_connection,
    managed_credential_storage,
    profile_access,
    profile_view,
    resolve_connection,
    resolve_profile,
)
from a2e.server.primary_grading import primary_plan

from .v1.datasets import DATASET_NODE_NAME, DATASET_VERSION_NODE_NAME, _get_db_examples


class _JobRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                if request.url.path.endswith(("/run-preview", "/run-experiment")):
                    generated = isinstance(exc.body, dict) and "version_id" in exc.body
                    schema = GeneratedRunRequest if generated else RunRequest
                    for issue in exc.errors():
                        loc = issue["loc"]
                        if len(loc) < 3 or loc[1] != schema.__name__:
                            continue
                        field = loc[2]
                        if field == "model_profile":
                            raise invalid(field, "请选择内置基准被测模型。") from None
                        if field in (*RunRequest.model_fields, *GeneratedRunRequest.model_fields):
                            raise invalid(field, "所选实验不支持此参数或取值超出范围。") from None
                if "/model-profiles" in request.url.path:
                    messages = {
                        "base_url": "请输入有效的 HTTP 或 HTTPS Base URL。",
                        "api_key": "请输入有效的 API Key。",
                        "name": "请输入配置名称。",
                        "model": "请输入模型名。",
                    }
                    for issue in exc.errors():
                        field = issue["loc"][-1]
                        if field in messages:
                            raise HTTPException(422, messages[field]) from None
                    raise HTTPException(422, "模型配置参数无效。") from None
                if "/adapter-settings" in request.url.path:
                    messages = {
                        "label": "请输入智能体名称。",
                        "project": "请填写智能体的能力说明、工具和规则。",
                        "connection": "请核对智能体的接入方式和连接参数。",
                        "access_token": "请输入有效的访问令牌。",
                    }
                    for issue in exc.errors():
                        loc = issue["loc"]
                        if len(loc) > 1 and (message := messages.get(loc[1])):
                            raise HTTPException(422, message) from None
                    raise HTTPException(422, "智能体配置参数无效。") from None
                # Validation may echo credentials from the request body.
                raise HTTPException(422, detail="评测请求参数无效。") from None

        return handle


router = APIRouter(tags=["evaluation"], route_class=_JobRoute)


# ─── routes ─────────────────────────────────────────────────────────────

def _can_edit_profiles(request: Request) -> bool:
    if request.app.state.authentication_enabled:
        return isinstance(request.user, A2EUser) and not request.user.is_viewer
    return can_access_managed_credentials(request)


def _require_profile_storage(request: Request) -> EncryptionService:
    if not _can_edit_profiles(request):
        raise HTTPException(403, "当前账号或访问方式不允许维护模型配置。")
    encryption = managed_credential_storage(request)
    if encryption is None:
        raise HTTPException(503, "请在服务端配置 A2E_SECRET 后重启，再保存或检查模型配置。")
    return encryption


ProfileStorage = Annotated[EncryptionService, Depends(_require_profile_storage)]
_profile_write = [Depends(is_not_locked)]


@router.get("/model-profiles")
async def get_profiles(request: Request) -> dict[str, Any]:
    access = profile_access(request)
    can_edit = _can_edit_profiles(request)
    profiles = []
    if can_edit:
        query = (
            select(WebModelProfile)
            .where(
                WebModelProfile.owner_id == access.owner_id,
                WebModelProfile.purpose.in_(PROFILE_PURPOSES),
            )
            .order_by(WebModelProfile.name, WebModelProfile.id)
        )
        async with request.app.state.db() as session:
            profiles = [profile_view(row, access) for row in await session.scalars(query)]
    return {
        "can_edit": can_edit,
        "key_storage_ready": access.decrypt is not None,
        "allowed_hosts": sorted(access.hosts) if access.hosts is not None else None,
        "profiles": profiles,
    }


@router.post("/model-profiles", dependencies=_profile_write, status_code=201)
async def create_profile(
    request: Request, body: ProfileCreate, storage: ProfileStorage,
) -> dict[str, Any]:
    access = profile_access(request)
    access.require_endpoint(body.base_url)
    row = WebModelProfile(
        id=uuid4().hex, version=1, provider="OpenAI 兼容", owner_id=access.owner_id,
        encrypted_api_key=storage.encrypt(body.api_key.get_secret_value().encode()),
        **body.fields_for_save(),
    )
    async with request.app.state.db() as session:
        session.add(row)
        return profile_view(row, access)


@router.put("/model-profiles/{profile_id}", dependencies=_profile_write)
async def edit_profile(
    request: Request, profile_id: str, body: ProfileEdit, storage: ProfileStorage,
) -> dict[str, Any]:
    access = profile_access(request)
    access.require_endpoint(body.base_url)
    changes = body.fields_for_save()
    if body.api_key is not None:
        changes["encrypted_api_key"] = storage.encrypt(
            body.api_key.get_secret_value().encode()
        )
    return await _update_profile(
        request, profile_id, body.version, changes,
        access=access, keep_key=body.api_key is None,
    )


@router.patch("/model-profiles/{profile_id}", dependencies=_profile_write)
async def set_profile_status(
    request: Request, profile_id: str, body: ProfileStatus, storage: ProfileStorage,
) -> dict[str, Any]:
    return await _update_profile(
        request, profile_id, body.version, {"enabled": body.enabled},
        access=profile_access(request),
    )


async def _update_profile(
    request: Request, profile_id: str, version: int, changes: dict[str, Any], *,
    access: ProfileAccess, keep_key: bool = False,
) -> dict[str, Any]:
    match = (
        WebModelProfile.owner_id == access.owner_id,
        WebModelProfile.id == profile_id,
        WebModelProfile.version == version,
        WebModelProfile.purpose.in_(PROFILE_PURPOSES),
    )
    statement = update(WebModelProfile).where(*match)
    if keep_key:
        statement = statement.where(
            WebModelProfile.base_url == changes["base_url"],
            WebModelProfile.encrypted_api_key.is_not(None),
        )
    async with request.app.state.db() as session:
        row = await session.scalar(
            statement.values(**changes, version=version + 1).returning(WebModelProfile)
        )
        if row is None:
            if keep_key and await session.scalar(select(WebModelProfile.id).where(*match)):
                raise HTTPException(422, "首次配置或修改 Base URL 时，请填写 API Key。")
            raise HTTPException(409, "配置不存在或版本已变更，请刷新后重试。")
        if row.enabled:
            access.require_endpoint(row.base_url)
            resolve_connection(row, access.decrypt)
        return profile_view(row, access)


@router.post("/model-profiles/{profile_id}/check")
async def check_profile(
    request: Request, profile_id: str, storage: ProfileStorage,
) -> dict[str, str]:
    async with request.app.state.db() as session:
        access = profile_access(request)
        row = await session.scalar(select(WebModelProfile).where(
            WebModelProfile.id == profile_id, WebModelProfile.owner_id == access.owner_id,
        ))
        if not row or row.purpose not in PROFILE_PURPOSES:
            raise HTTPException(404, "模型配置不存在。")
        access.require_endpoint(row.base_url)
        resolved = resolve_connection(row, storage.decrypt)
    return {"status": await check_connection(resolved)}


@router.get("/registry")
def get_registry() -> JSONResponse:
    return JSONResponse(load_registry())


@router.get("/capabilities")
async def get_capabilities(request: Request) -> dict[str, Any]:
    ready = await benchmark_model_ready(request.app.state.db, profile_access(request))
    return await capabilities(model_ready=ready)


@router.get("/generated-run-requirements")
async def generated_run_requirements(
    request: Request, dataset: str, version: str,
) -> dict[str, Any]:

    try:
        dataset_id = from_global_id_with_expected_type(
            GlobalID.from_id(dataset), DATASET_NODE_NAME
        )
        version_id = from_global_id_with_expected_type(
            GlobalID.from_id(version), DATASET_VERSION_NODE_NAME
        )
    except ValueError as exc:
        raise HTTPException(422, detail="测试集或版本编号无效。") from exc

    async with request.app.state.db() as session:
        metadata = await session.scalar(
            select(Dataset.metadata_)
            .select_from(DatasetVersion)
            .join(Dataset, Dataset.id == DatasetVersion.dataset_id)
            .where(
                DatasetVersion.id == version_id,
                DatasetVersion.dataset_id == dataset_id,
                Dataset.metadata_["source"].as_string() == "generated",
            )
        )
        if metadata is None:
            raise HTTPException(404, detail="在该自定义测试集中找不到所选版本。")
        _, examples = await _get_db_examples(
            session=session, id=dataset, version_id=version
        )
    return {
        "samples": len(examples), "project_name": metadata["agent_project"]["name"],
        "needs_judge": any(item.output.get("answer_mode") == "rubric" for item in examples),
        "generator_model": metadata.get("generator_model"),
    }


async def _generated_dataset_command(
    request: Request, selection: GeneratedRunRequest
) -> ExperimentCommand:
    db = request.app.state.db
    adapter = await resolve_adapter(request, selection.agent)
    if selection.use_agent_dataset and (
        adapter.dataset_version_id is None
        or str(GlobalID(DATASET_VERSION_NODE_NAME, str(adapter.dataset_version_id)))
        != selection.version_id
    ):
        raise HTTPException(409, "智能体的当前测试集已变更，请刷新后重新运行。")
    requirements = await generated_run_requirements(
        request, selection.dataset, selection.version_id
    )
    judge = None
    if requirements["needs_judge"]:
        if selection.judge_profile is None:
            raise invalid("judge_profile", "自由回答用例需要选择网页中已保存的裁判模型配置。")
        judge = await resolve_profile(
            db, selection.judge_profile, "judge", access=profile_access(request),
        )
        if judge.profile.model == requirements["generator_model"]:
            raise HTTPException(422, "裁判模型不能与生成模型相同。")
    elif selection.judge_profile:
        raise HTTPException(422, "该版本仅含固定答案用例，无需指定裁判模型。")
    try:
        settings = await asyncio.to_thread(generated_run_settings)
    except RunnerError as exc:
        raise HTTPException(503, str(exc)) from None
    return generated_command(selection, adapter, judge, requirements, settings)


@router.get("/generated-adapters")
async def list_generated_adapters(request: Request) -> list[dict[str, Any]]:
    if not can_access_managed_credentials(request):
        return []
    return await list_adapters(request, management=False)


@router.get("/adapter-settings")
async def get_adapter_settings(request: Request) -> dict[str, Any]:
    allowed = can_access_managed_credentials(request)
    admin = allowed and can_manage_workspace(request)
    return {
        "admin": admin,
        "key_storage_ready": admin and managed_credential_storage(request) is not None,
        "local_runner_ready": admin and local_agent_root(request) is not None,
        "adapters": (
            await list_adapters(request, management=admin, workspace=True) if allowed else []
        ),
    }


@router.post("/adapter-settings", dependencies=[Depends(is_not_locked)], status_code=201)
async def create_adapter_settings(
    request: Request, body: AdapterInput,
) -> dict[str, Any]:
    return await save_adapter(request, body)


@router.put("/adapter-settings/{adapter_id}", dependencies=[Depends(is_not_locked)])
async def edit_adapter_settings(
    request: Request, adapter_id: AdapterId, body: AdapterEdit,
) -> dict[str, Any]:
    return await save_adapter(
        request, body, existing=AdapterChoice(id=adapter_id, version=body.version),
    )


@router.put("/adapter-settings/{adapter_id}/dataset", dependencies=[Depends(is_not_locked)])
async def set_adapter_dataset(
    request: Request, adapter_id: AdapterId, body: DatasetAssignment,
) -> dict[str, Any]:
    return await assign_dataset(request, adapter_id, body)


async def _prepare_run(
    request: Request, req: ExperimentRunRequest, job_id: str,
) -> ExperimentCommand:
    if isinstance(req, RunRequest):
        model = await resolve_profile(
            request.app.state.db, req.model_profile, "benchmark", access=profile_access(request),
        )
        try:
            dataset = GlobalID.from_id(req.dataset)
        except ValueError:
            pass  # Built-in benchmarks use registry names.
        else:
            if dataset.type_name == DATASET_NODE_NAME:
                raise HTTPException(422, detail="运行自建测试集必须指定版本。")
        row = await validate_combination(req)
        command = benchmark_command(req, row, job_id, model)
    else:
        command = await _generated_dataset_command(request, req)
    if request.app.state.authentication_enabled:
        # The runner's REST and trace calls must resolve to the submitting account.
        header = request.headers.get("Authorization")
        token = (
            header.partition(" ")[2] if header else request.cookies[A2E_ACCESS_TOKEN_COOKIE_NAME]
        )
        run_root = get_working_dir() / "workspaces" / str(request.user.identity) / "legacy-runs"
        command.overrides.update(
            A2E_API_KEY=token, A2E_CLIENT_HEADERS="", A2E_LEGACY_RUN_ROOT=str(run_root),
        )
    if req.extensions:
        command.snapshot["extensions"] = await automatic_preview(
            request.app.state.db, req.extensions, req.dataset, command.snapshot["selected_n"],
            command.snapshot.get("primary_metric"), access=profile_access(request),
        )
    return command


def _preview_id(command: ExperimentCommand) -> str:
    return sha256(json.dumps(command.snapshot, sort_keys=True).encode()).hexdigest()


@router.post("/run-preview", dependencies=[Depends(is_not_locked)])
async def preview_experiment(
    request: Request, req: ExperimentRunRequest,
    idempotency_key: Annotated[UUID | None, Header()] = None,
) -> dict[str, Any]:
    job_id = (idempotency_key or uuid4()).hex
    command = await _prepare_run(request, req, job_id)
    return {
        "idempotency_key": job_id, "preview_id": _preview_id(command),
        "snapshot": command.snapshot,
    }


@router.post("/run-experiment", dependencies=[Depends(is_not_locked)])
async def run_experiment(
    request: Request,
    req: ExperimentRunRequest,
    idempotency_key: Annotated[UUID | None, Header()] = None,
    preview_id: Annotated[str | None, Header(alias="X-Run-Preview")] = None,
) -> JSONResponse:
    db = request.app.state.db
    job_id = (idempotency_key or uuid4()).hex
    command = await _prepare_run(request, req, job_id)
    if preview_id is not None and preview_id != _preview_id(command):
        raise HTTPException(409, "运行条件与预览不一致，请重新预览。")
    try:
        job, created = await register_job(
            db, job_id, req, command.snapshot, owner_id=jobs.owner(request),
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if created:
        request.state.benchmark_run_tasks.start(job_id, command)
    else:
        job = await get_benchmark_job(db, job_id)
    payload = serialize_job(job)
    payload.update(job_id=job_id, detail=job.message)
    return JSONResponse(jsonable_encoder(payload))


@router.get("/metric-groups")
async def metric_groups(request: Request) -> dict[str, Any]:
    catalog = (await asyncio.to_thread(runtime)).catalog()
    if request.app.state.authentication_enabled:
        catalog["jev_configured"] = False
    return catalog


@router.post("/experiments/{experiment_id}/evaluations/preview",
             dependencies=[Depends(is_not_locked)])
async def evaluation_preview(
    request: Request, experiment_id: str, body: EvaluationRequest,
) -> dict[str, Any]:
    plan = await prepare(
        request.app.state.db, experiment_key(experiment_id), body,
        access=profile_access(request),
    )
    return plan.preview


@router.post("/experiments/{experiment_id}/evaluations",
             dependencies=[Depends(is_not_locked)], status_code=202)
async def evaluate(
    request: Request, experiment_id: str, body: EvaluationRequest,
) -> dict[str, Any]:
    eid = experiment_key(experiment_id)
    plan = await prepare(request.app.state.db, eid, body, access=profile_access(request))
    check_confirmation(plan, body)
    return await request.state.benchmark_run_tasks.evaluations.submit(
        eid, body, plan, owner_id=jobs.owner(request),
    )


@router.get("/experiments/{experiment_id}/evaluations")
async def evaluation_progress(
    request: Request, experiment_id: str, job_id: str | None = None,
) -> dict[str, Any] | None:
    return await latest(request.app.state.db, experiment_key(experiment_id), job_id)


@router.get("/experiments/{experiment_id}/outcome")
async def get_experiment_outcome(request: Request, experiment_id: str) -> dict[str, Any]:
    result = await experiment_outcome(request.app.state.db, experiment_key(experiment_id))
    if result is None:
        raise HTTPException(404, detail="未找到该实验。")
    return result


@router.get("/jobs/{job_id}")
async def get_job(request: Request, job_id: str) -> JSONResponse:
    return JSONResponse(jsonable_encoder(await jobs.detail(request.app.state.db, job_id)))


@router.get("/jobs")
async def list_jobs(
    request: Request, limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    kind: jobs.Kind | None = None, status: jobs.Status | None = None,
) -> JSONResponse:
    if page is not None or kind or status:
        result = await jobs.page(request.app.state.db, page or 1, limit or 10, kind, status)
        return JSONResponse(jsonable_encoder(result))
    recent = await recent_benchmark_jobs(request.app.state.db, limit)
    return JSONResponse(jsonable_encoder({"jobs": [serialize_job(job) for job in recent]}))


@router.post("/jobs/{job_id}/cancel", dependencies=[Depends(is_not_locked)])
async def cancel_job(request: Request, job_id: str) -> dict[str, Any]:
    return await jobs.cancel(request, job_id)


@router.post("/jobs/{job_id}/retry/preview", dependencies=[Depends(is_not_locked)])
async def preview_retry(
    request: Request, job_id: str, body: RetryRequest,
) -> dict[str, Any]:
    return await _retry(request, job_id, body, submit=False)


@router.post("/jobs/{job_id}/retry", dependencies=[Depends(is_not_locked)], status_code=202)
async def retry_job(request: Request, job_id: str, body: RetryRequest) -> dict[str, Any]:
    return await _retry(request, job_id, body, submit=True)


async def _retry(
    request: Request, job_id: str, body: RetryRequest, *, submit: bool,
) -> dict[str, Any]:
    db = request.app.state.db
    user = jobs.owner(request)
    source = await jobs.find_job(db, job_id)
    if source.status in ("pending", "running", "cancelling"):
        raise HTTPException(409, "请等待原任务结束。")
    if body.mode != "rerun" and body.changes.model_dump(exclude_none=True):
        raise HTTPException(422, "仅整场重新运行可修改参数。")
    key = body.idempotency_key or uuid4().hex
    if submit and (not body.preview_id or not body.idempotency_key):
        raise HTTPException(422, "请先预览并确认范围。")
    plan = None
    choice = EvaluationRequest()
    info: dict[str, Any] = dict(parent_id=job_id, mode=body.mode, idempotency_key=key)
    if body.mode in ("failed", "rerun"):
        if not isinstance(source, BenchmarkRunJob):
            raise HTTPException(422, "评测任务不能重跑智能体。")
        config = original(source, body)
        scope = None
        if body.mode == "failed" or (source.snapshot or {}).get("sampling_strategy") == "replay":
            scope = await scope_for(db, source, body.mode == "failed")
            if isinstance(config, RunRequest):
                config.n = len(scope["tasks"])
        command = bind_replay(
            source, await _prepare_run(request, config, key), scope, body,
        )
        info.update(snapshot=command.snapshot, scope=scope, calls_agent=True)
    elif body.mode == "grade":
        parent = source
        while (isinstance(parent, ExtensionJob) and parent.selection.get("primary")
               and parent.parent_id):
            parent = await jobs.find_job(db, parent.parent_id)
        if not isinstance(parent, BenchmarkRunJob) or not parent.experiment_id:
            raise HTTPException(422, "找不到可补主评分的实验。")
        eid = experiment_key(parent.experiment_id)
        plan = await primary_plan(db, parent, eid, access=profile_access(request))
        info.update(grading=plan.preview, calls_agent=False)
    else:
        if not isinstance(source, ExtensionJob) or source.selection.get("primary"):
            raise HTTPException(422, "请从扩展评测任务选择重试。")
        eid = source.experiment_id
        exact = source.status == "error" and bool(source.progress["failed"])
        choice = EvaluationRequest.model_validate({
            **source.selection, "retry_of": source.id if exact else None,
            "force": source.selection["force"] if exact else False,
        })
        plan = await prepare(db, eid, choice, access=profile_access(request))
        if not plan.targets:
            raise HTTPException(422, "没有可补评的指标，请在评估分析核查依赖和证据。")
        if plan.preview["needs_judge"] and not plan.judge:
            raise HTTPException(422, "请在评估分析选择裁判配置。")
        info.update(grading=plan.preview, calls_agent=False)
    info["preview_id"] = sha256(json.dumps(info, sort_keys=True).encode()).hexdigest()
    if not submit:
        return info
    if body.preview_id != info["preview_id"]:
        raise HTTPException(409, "范围、结果或配置已变化，请重新预览。")
    tasks = request.state.benchmark_run_tasks
    async with db() as session:
        if await session.get(ExtensionJob if not plan else BenchmarkRunJob, key):
            raise HTTPException(409, "该标识已用于其他类型的任务。")
    if plan:
        result = await tasks.evaluations.submit(
            eid, choice, plan, owner_id=user, parent_id=job_id, job_id=key,
        )
        return await jobs.detail(db, result["id"])
    try:
        job, created = await register_job(
            db, key, config, command.snapshot, owner_id=user, parent_id=job_id,
        )
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    if created:
        tasks.start(key, command)
    return serialize_job(job)
