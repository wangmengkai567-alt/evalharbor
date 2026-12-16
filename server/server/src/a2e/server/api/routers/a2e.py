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

from a2e.db.insertion.helpers import insert_on_conflict
from a2e.db.models import AdapterSettings, Dataset, DatasetVersion, WebModelProfile
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import is_admin, is_not_locked, require_admin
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
from a2e.server.benchmark_runs import (
    read_jobs,
    register_job,
    serialize_job,
)
from a2e.server.extension_jobs import check_confirmation, experiment_key, latest
from a2e.server.extension_plans import EvaluationRequest, automatic_preview, prepare, runtime
from a2e.server.generated_adapters import AdapterEdit, approved_adapters
from a2e.server.model_profiles import (
    ProfileEdit,
    ProfileInput,
    ProfileStatus,
    check_connection,
    connections,
    profile_view,
    resolve_connection,
    resolve_profile,
)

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
                        if field in (*RunRequest.model_fields, *GeneratedRunRequest.model_fields):
                            raise invalid(field, "所选实验不支持此参数或取值超出范围。") from None
                # Union validation may echo the entire payload, including api_key.
                raise HTTPException(422, detail="评测请求参数无效。") from None

        return handle


a2e_router = APIRouter(prefix="/a2e", tags=["A2E"], route_class=_JobRoute)


# ─── routes ─────────────────────────────────────────────────────────────

_admin_write = [Depends(require_admin), Depends(is_not_locked)]


@a2e_router.get("/model-profiles")
async def get_profiles(request: Request) -> dict[str, Any]:
    admin = is_admin(request)
    query = select(WebModelProfile).order_by(WebModelProfile.name, WebModelProfile.id)
    if not admin:
        query = query.where(WebModelProfile.enabled.is_(True))
    async with request.app.state.db() as session:
        profiles = [profile_view(row, admin) for row in await session.scalars(query)]
    return {
        "admin": admin, "profiles": profiles,
        "credentials": [
            {"id": name, "base_url": conn.endpoint, "configured": bool(conn.key())}
            for name, conn in connections().items()
        ] if admin else [],
    }


@a2e_router.post("/model-profiles", dependencies=_admin_write, status_code=201)
async def create_profile(request: Request, body: ProfileInput) -> dict[str, Any]:
    row = WebModelProfile(id=uuid4().hex, version=1, **body.validated())
    async with request.app.state.db() as session:
        session.add(row)
        return profile_view(row, True)


@a2e_router.put("/model-profiles/{profile_id}", dependencies=_admin_write)
async def edit_profile(request: Request, profile_id: str, body: ProfileEdit) -> dict[str, Any]:
    return await _update_profile(request, profile_id, body.version, body.validated())


@a2e_router.patch("/model-profiles/{profile_id}", dependencies=_admin_write)
async def set_profile_status(
    request: Request, profile_id: str, body: ProfileStatus,
) -> dict[str, Any]:
    # Deactivation must still work after the deployment removes a credential alias.
    return await _update_profile(request, profile_id, body.version, {"enabled": body.enabled})


async def _update_profile(
    request: Request, profile_id: str, version: int, changes: dict[str, Any],
) -> dict[str, Any]:
    async with request.app.state.db() as session:
        row = await session.scalar(
            update(WebModelProfile)
            .where(WebModelProfile.id == profile_id, WebModelProfile.version == version)
            .values(**changes, version=version + 1)
            .returning(WebModelProfile)
        )
        if row is None:
            raise HTTPException(409, "配置不存在或版本已变更，请刷新后重试。")
        if row.enabled:
            resolve_connection(row)
        return profile_view(row, True)


@a2e_router.post("/model-profiles/{profile_id}/check", dependencies=[Depends(require_admin)])
async def check_profile(request: Request, profile_id: str) -> dict[str, str]:
    async with request.app.state.db() as session:
        row = await session.get(WebModelProfile, profile_id)
        if not row:
            raise HTTPException(404, "模型配置不存在。")
        resolved = resolve_connection(row)
    return {"status": await check_connection(resolved)}


@a2e_router.get("/registry")
def get_registry() -> JSONResponse:
    return JSONResponse(load_registry())


@a2e_router.get("/capabilities")
async def get_capabilities(request: Request) -> dict[str, Any]:
    return await capabilities(request.app.state.db)


@a2e_router.get("/run-options")
async def get_workspace_run_options(request: Request) -> dict[str, list[str]]:
    return (await capabilities(request.app.state.db))["options"]


@a2e_router.get("/generated-run-requirements")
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
    entry = (await approved_adapters(db)).get(selection.agent)
    if not entry or not entry[1]:
        raise HTTPException(422, "所选适配器未安装、未获批准或已停用。")
    adapter = entry[0]
    if not adapter.accepts_model and selection.model_profile:
        raise HTTPException(422, "此适配器由外部服务决定被测模型。")
    requirements = await generated_run_requirements(
        request, selection.dataset, selection.version_id
    )
    target = None
    if adapter.accepts_model:
        target = await resolve_profile(db, selection.model_profile, "target")
    judge = None
    if requirements["needs_judge"]:
        judge = await resolve_profile(db, selection.judge_profile, "judge")
        if judge and judge.profile.model == requirements["generator_model"]:
            raise HTTPException(422, "裁判模型不能与生成模型相同。")
    elif selection.judge_profile:
        raise HTTPException(422, "该版本仅含固定答案用例，无需指定裁判模型。")
    return generated_command(selection, adapter, target, judge, requirements, entry[2])


@a2e_router.get("/generated-adapters")
async def list_generated_adapters(
    request: Request, include_disabled: bool = False,
) -> list[dict[str, Any]]:
    if include_disabled:
        require_admin(request)
    return [
        {"id": key, "label": adapter.label, "enabled": enabled,
         "accepts_model": adapter.accepts_model}
        for key, (adapter, enabled, _) in (await approved_adapters(request.app.state.db)).items()
        if enabled or include_disabled
    ]


@a2e_router.put("/generated-adapters/{adapter_id}", dependencies=_admin_write)
async def edit_adapter(request: Request, adapter_id: str, body: AdapterEdit) -> dict[str, Any]:
    db = request.app.state.db
    if adapter_id not in await approved_adapters(db):
        raise HTTPException(404, "只能维护已安装、已批准的适配器。")
    async with db() as session:
        await session.execute(insert_on_conflict(
            {"id": adapter_id, **body.model_dump()}, table=AdapterSettings, dialect=db.dialect,
            unique_by=("id",), constraint_name="pk_adapter_settings", set_=body.model_dump(),
        ))
    return {"id": adapter_id, **body.model_dump()}


async def _prepare_run(
    request: Request, req: ExperimentRunRequest, job_id: str,
) -> ExperimentCommand:
    if isinstance(req, RunRequest):
        if req.api_base is not None or req.api_key is not None:
            require_admin(request)
        try:
            dataset = GlobalID.from_id(req.dataset)
        except ValueError:
            pass  # Built-in benchmarks use registry names.
        else:
            if dataset.type_name == DATASET_NODE_NAME:
                raise HTTPException(422, detail="运行自建测试集必须指定版本。")
        if req.model_profile and any(v is not None for v in (req.model, req.api_base, req.api_key)):
            raise HTTPException(422, "选用配置时不能覆盖模型、服务地址或凭据。")
        row = await validate_combination(request.app.state.db, req)
        target = await resolve_profile(request.app.state.db, req.model_profile, "target")
        command = benchmark_command(req, target, row, job_id)
    else:
        command = await _generated_dataset_command(request, req)
    if req.extensions:
        command.snapshot["extensions"] = await automatic_preview(
            request.app.state.db, req.extensions, req.dataset, command.snapshot["selected_n"],
            command.snapshot.get("primary_metric"),
        )
    return command


def _preview_id(command: ExperimentCommand) -> str:
    return sha256(json.dumps(command.snapshot, sort_keys=True).encode()).hexdigest()


@a2e_router.post("/run-preview", dependencies=[Depends(is_not_locked)])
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


@a2e_router.post("/run-experiment", dependencies=[Depends(is_not_locked)])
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
        job, created = await register_job(db, job_id, req, command.snapshot)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if created:
        request.state.benchmark_run_tasks.start(job_id, command)
    else:
        job = (await read_jobs(db, job_id=job_id))[0]
    payload = serialize_job(job)
    payload.update(job_id=job_id, detail=job.message)
    return JSONResponse(jsonable_encoder(payload))


@a2e_router.get("/metric-groups")
async def metric_groups() -> dict[str, Any]:
    return (await asyncio.to_thread(runtime)).catalog()


@a2e_router.post("/experiments/{experiment_id}/evaluations/preview",
                 dependencies=[Depends(is_not_locked)])
async def evaluation_preview(
    request: Request, experiment_id: str, body: EvaluationRequest,
) -> dict[str, Any]:
    return (await prepare(request.app.state.db, experiment_key(experiment_id), body)).preview


@a2e_router.post("/experiments/{experiment_id}/evaluations",
                 dependencies=[Depends(is_not_locked)], status_code=202)
async def evaluate(
    request: Request, experiment_id: str, body: EvaluationRequest,
) -> dict[str, Any]:
    eid = experiment_key(experiment_id)
    plan = await prepare(request.app.state.db, eid, body)
    check_confirmation(plan, body)
    return await request.state.benchmark_run_tasks.evaluations.submit(eid, body, plan)


@a2e_router.get("/experiments/{experiment_id}/evaluations")
async def evaluation_progress(
    request: Request, experiment_id: str, job_id: str | None = None,
) -> dict[str, Any] | None:
    return await latest(request.app.state.db, experiment_key(experiment_id), job_id)


@a2e_router.get("/experiments/{experiment_id}/outcome")
async def get_experiment_outcome(request: Request, experiment_id: str) -> dict[str, Any]:
    try:
        row_id = from_global_id_with_expected_type(GlobalID.from_id(experiment_id), "Experiment")
    except ValueError as exc:
        raise HTTPException(422, detail="实验编号无效。") from exc
    result = await experiment_outcome(request.app.state.db, row_id)
    if result is None:
        raise HTTPException(404, detail="未找到该实验。")
    return result


@a2e_router.get("/jobs/{job_id}")
async def get_job(request: Request, job_id: str) -> JSONResponse:
    jobs = await read_jobs(request.app.state.db, job_id=job_id)
    if not jobs:
        raise HTTPException(status_code=404, detail="未找到该任务")
    return JSONResponse(jsonable_encoder(serialize_job(jobs[0])))


@a2e_router.get("/jobs")
async def list_jobs(
    request: Request, limit: Annotated[int | None, Query(ge=1, le=100)] = None
) -> JSONResponse:
    jobs = await read_jobs(request.app.state.db, limit=limit)
    return JSONResponse(jsonable_encoder({"jobs": [serialize_job(job) for job in jobs]}))


@a2e_router.get("/", include_in_schema=False)
def aep_root() -> JSONResponse:
    return JSONResponse({"name": "A2E", "ui": "/?view=tasks"})
