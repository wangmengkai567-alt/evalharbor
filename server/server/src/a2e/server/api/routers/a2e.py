"""Routes for submitting and tracking benchmark experiments."""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Coroutine
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from sqlalchemy import select
from strawberry.relay import GlobalID

from a2e.db.models import Dataset, DatasetVersion
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.authorization import is_not_locked, require_admin
from a2e.server.benchmark_commands import (
    WORKSPACE_RUN_OPTIONS,
    ExperimentCommand,
    ExperimentRunRequest,
    GeneratedRunRequest,
    RunRequest,
    benchmark_command,
    generated_command,
)
from a2e.server.benchmark_outcomes import experiment_outcome
from a2e.server.benchmark_process import read_registry
from a2e.server.benchmark_runs import (
    read_jobs,
    register_job,
    serialize_job,
)
from a2e.server.generated_adapters import generated_adapters

from .v1.datasets import DATASET_NODE_NAME, DATASET_VERSION_NODE_NAME


class _JobRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError:
                # Union validation may echo the entire payload, including api_key.
                raise HTTPException(422, detail="评测请求参数无效。") from None

        return handle


a2e_router = APIRouter(prefix="/a2e", tags=["A2E"], route_class=_JobRoute)


# ─── routes ─────────────────────────────────────────────────────────────

@a2e_router.get("/registry")
def get_registry() -> JSONResponse:
    try:
        return JSONResponse(read_registry())
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=503, detail="读取评测选项超时。") from exc
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="无法读取 task 环境中的评测选项。") from exc


@a2e_router.get("/run-options")
def get_workspace_run_options() -> dict[str, list[str]]:
    return WORKSPACE_RUN_OPTIONS


async def _generated_dataset_command(
    request: Request, selection: GeneratedRunRequest
) -> ExperimentCommand:
    try:
        adapter = generated_adapters().get(selection.agent)
    except ValueError as exc:
        raise HTTPException(503, detail=str(exc)) from exc
    if adapter is None:
        raise HTTPException(422, detail="所选适配器尚未在服务端注册。")

    try:
        dataset_id = from_global_id_with_expected_type(
            GlobalID.from_id(selection.dataset), DATASET_NODE_NAME
        )
        version_id = from_global_id_with_expected_type(
            GlobalID.from_id(selection.version_id), DATASET_VERSION_NODE_NAME
        )
    except ValueError as exc:
        raise HTTPException(422, detail="测试集或版本编号无效。") from exc

    async with request.app.state.db() as session:
        version = await session.scalar(
            select(DatasetVersion.id)
            .join(Dataset, Dataset.id == DatasetVersion.dataset_id)
            .where(
                DatasetVersion.id == version_id,
                DatasetVersion.dataset_id == dataset_id,
                Dataset.metadata_["source"].as_string() == "generated",
            )
        )
    if version is None:
        raise HTTPException(404, detail="在该自定义测试集中找不到所选版本。")
    return generated_command(selection, adapter)


@a2e_router.get("/generated-adapters")
def list_generated_adapters() -> list[dict[str, str]]:
    try:
        return [
            {"id": adapter_id, "label": adapter.label}
            for adapter_id, adapter in generated_adapters().items()
        ]
    except ValueError as exc:
        raise HTTPException(503, detail=str(exc)) from exc


@a2e_router.post("/run-experiment", dependencies=[Depends(is_not_locked)])
async def run_experiment(
    request: Request,
    req: ExperimentRunRequest,
    idempotency_key: Annotated[UUID | None, Header()] = None,
) -> JSONResponse:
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
        command = benchmark_command(req)
    else:
        command = await _generated_dataset_command(request, req)
    db = request.app.state.db
    job_id = (idempotency_key or uuid4()).hex
    try:
        job, created = await register_job(db, job_id, req)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if created:
        request.state.benchmark_run_tasks.start(job_id, command)
    else:
        job = (await read_jobs(db, job_id=job_id))[0]
    payload = serialize_job(job)
    payload.update(job_id=job_id, detail=job.message)
    return JSONResponse(jsonable_encoder(payload))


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
