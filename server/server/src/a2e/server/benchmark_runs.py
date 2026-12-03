"""Own workspace benchmark execution and its durable submission state."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import signal
import subprocess
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from hashlib import sha256
from pathlib import Path
from time import time
from typing import Any, Literal

from pydantic import BaseModel, PositiveInt
from sqlalchemy import select, update

from a2e.datetime_utils import normalize_datetime
from a2e.db.insertion.helpers import OnConflict, insert_on_conflict
from a2e.db.models import BenchmarkRunJob
from a2e.server.types import DbSessionFactory

logger = logging.getLogger(__name__)

WORKSPACE_RUN_OPTIONS = {"mmlu": ["agno", "langgraph"], "mmlu-pro": ["agno", "langgraph"]}
_ACTIVE = ("pending", "running")
_HEARTBEAT_SECONDS = 4
_LEASE_SECONDS = 18
_INTERRUPTED_MESSAGE = "服务停止，实验已中断。可以重新发起实验。"


class RunRequest(BaseModel):
    dataset: str
    agent: str
    n: PositiveInt | Literal["all"] = 1
    domain: str | None = None
    model: str | None = None
    api_base: str | None = None
    api_key: str | None = None


def serialize_job(job: BenchmarkRunJob) -> dict[str, Any]:
    return {
        "id": job.id,
        "dataset": job.dataset,
        "agent": job.agent,
        "n": job.n,
        "status": job.status,
        "message": job.message,
        "created_at": normalize_datetime(job.created_at),
        "experiment_id": job.experiment_id,
        "experiment_url": f"/?experimentId={job.experiment_id}" if job.experiment_id else None,
    }


async def register_job(
    db: DbSessionFactory, job_id: str, configuration: RunRequest
) -> tuple[BenchmarkRunJob, bool]:
    fingerprint = sha256(configuration.model_dump_json().encode()).hexdigest()
    statement = insert_on_conflict(
        {
            "id": job_id,
            "request_fingerprint": fingerprint,
            "dataset": configuration.dataset,
            "agent": configuration.agent,
            "n": configuration.n,
            "status": "pending",
            "message": "实验已提交。",
            "lease_expires_at": time() + _LEASE_SECONDS,
        },
        table=BenchmarkRunJob,
        dialect=db.dialect,
        unique_by=("id",),
        constraint_name="pk_benchmark_run_jobs",
        on_conflict=OnConflict.DO_NOTHING,
    ).returning(BenchmarkRunJob)
    async with db() as session:
        created = (await session.scalars(statement)).one_or_none()
        if created is not None:
            return created, True
        existing = await session.get_one(BenchmarkRunJob, job_id)
        if existing.request_fingerprint != fingerprint:
            raise ValueError("该提交标识已用于另一组实验参数。")
        return existing, False


async def read_jobs(
    db: DbSessionFactory, *, job_id: str | None = None, limit: int | None = None
) -> list[BenchmarkRunJob]:
    query = select(BenchmarkRunJob).order_by(
        BenchmarkRunJob.created_at.desc(), BenchmarkRunJob.id.desc()
    )
    if job_id is not None:
        query = query.where(BenchmarkRunJob.id == job_id)
    if limit is not None:
        # Always surface unfinished jobs, even when they are older than the recent-job limit.
        recent = query.with_only_columns(BenchmarkRunJob.id).limit(limit)
        query = query.where(
            BenchmarkRunJob.id.in_(recent) | BenchmarkRunJob.status.in_(_ACTIVE)
        )
    async with db() as session:
        jobs = list(await session.scalars(query))
        now = time()
        expired_ids = [
            job.id for job in jobs if job.status in _ACTIVE and job.lease_expires_at <= now
        ]
        if expired_ids:
            await session.execute(
                update(BenchmarkRunJob)
                .where(
                    BenchmarkRunJob.id.in_(expired_ids),
                    BenchmarkRunJob.status.in_(_ACTIVE),
                    BenchmarkRunJob.lease_expires_at <= now,
                )
                .values(status="interrupted", message=_INTERRUPTED_MESSAGE)
            )
            jobs = list(await session.scalars(query.execution_options(populate_existing=True)))
        return jobs


async def _update_active(db: DbSessionFactory, job_id: str, **values: Any) -> bool:
    async with db() as session:
        updated = await session.scalar(
            update(BenchmarkRunJob)
            .where(BenchmarkRunJob.id == job_id, BenchmarkRunJob.status.in_(_ACTIVE))
            .values(**values)
            .returning(BenchmarkRunJob.id)
        )
        return updated is not None


class BenchmarkRunTasks:
    def __init__(self, db: DbSessionFactory) -> None:
        self._db = db
        self._tasks: dict[str, asyncio.Task[None]] = {}

    def start(self, job_id: str, configuration: RunRequest) -> None:
        task = asyncio.create_task(_execute_job(self._db, job_id, configuration))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job_id, None))

    async def stop(self) -> None:
        active = tuple(self._tasks.items())
        for _, task in active:
            task.cancel()
        await asyncio.gather(*(task for _, task in active), return_exceptions=True)
        for job_id, _ in active:
            await _update_active(
                self._db, job_id, status="interrupted", message=_INTERRUPTED_MESSAGE
            )


@asynccontextmanager
async def benchmark_run_tasks(db: DbSessionFactory) -> AsyncIterator[BenchmarkRunTasks]:
    runs = BenchmarkRunTasks(db)
    try:
        yield runs
    finally:
        await runs.stop()


def _task_command(args: tuple[str, ...]) -> tuple[list[str], Path]:
    uv = shutil.which(os.environ.get("UV", "uv"))
    if uv is None:
        raise RuntimeError("找不到 uv，请确认启动 A²E 的环境可以执行 uv。")
    script = Path("task/examples/run_experiment.py")
    root = next(
        (parent for parent in Path(__file__).resolve().parents if (parent / script).is_file()),
        None,
    )
    if root is None:
        raise RuntimeError("找不到实验运行器，请从 A²E 仓库启动服务。")
    command = [uv, "run", "--project", "task", "--frozen", "--no-sync"]
    if (root / ".env").is_file():
        command.extend(["--env-file", ".env"])
    return [*command, "python", str(script), *args], root


def read_registry() -> dict[str, Any]:
    command, root = _task_command(("--list",))
    completed = subprocess.run(
        command,
        cwd=root,
        env={**os.environ, "PYTHONUTF8": "1"},
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        check=False,
    )
    if completed.returncode:
        raise RuntimeError(_runner_error(completed.stderr))
    return json.loads(completed.stdout)


def _runner_error(output: str) -> str:
    diagnostic = output.lower()
    if "failed to spawn" in diagnostic or "modulenotfounderror" in diagnostic:
        return "评测环境缺少依赖，请在仓库根目录执行 uv sync --project task --frozen --all-packages。"
    if "unknown dataset" in diagnostic or "unknown agent" in diagnostic:
        return "评测环境中没有注册所选的基准测试或智能体框架。"
    if "requested" in diagnostic and "contains only" in diagnostic:
        return "样本数超过了这项基准可用的题目数。"
    if "huggingface" in diagnostic:
        return "无法加载基准数据，请检查 Hugging Face 的连接或本地数据缓存。"
    auth_errors = ("authenticationerror", "error code: 401", "status code: 401", "api_key client option")
    if any(hint in diagnostic for hint in auth_errors):
        return "模型接口认证失败，请检查服务端的模型密钥和接口地址。"
    return "评测运行器执行失败，请查看 A²E 的服务日志。"


async def _stop_process(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
    if os.name == "nt":
        stop = await asyncio.create_subprocess_exec(
            "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        await stop.wait()
    else:
        with suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGTERM)
    try:
        await asyncio.wait_for(process.wait(), timeout=4)
    except TimeoutError:
        with suppress(ProcessLookupError):
            if os.name == "nt":
                process.kill()
            else:
                os.killpg(process.pid, signal.SIGKILL)
        await process.wait()


async def _run_process(
    db: DbSessionFactory, job_id: str, args: list[str], overrides: dict[str, str]
) -> bool:
    command, root = _task_command(tuple(args))
    process = await asyncio.create_subprocess_exec(
        *command,
        cwd=root,
        env={**os.environ, "PYTHONUTF8": "1", **overrides},
        stdout=subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=os.name == "posix",
    )
    communication = asyncio.create_task(process.communicate())
    try:
        while True:
            done, _ = await asyncio.wait([communication], timeout=_HEARTBEAT_SECONDS)
            if done:
                _, stderr = communication.result()
                if process.returncode:
                    logger.warning("Experiment job %s exited with code %s", job_id, process.returncode)
                    raise RuntimeError(_runner_error(stderr.decode("utf-8", errors="replace")))
                return True
            if not await _update_active(db, job_id, lease_expires_at=time() + _LEASE_SECONDS):
                return False
    finally:
        await _stop_process(process)
        if not communication.done():
            communication.cancel()
            await asyncio.gather(communication, return_exceptions=True)


async def _execute_job(db: DbSessionFactory, job_id: str, req: RunRequest) -> None:
    try:
        if not await _update_active(
            db,
            job_id,
            status="running",
            message="正在加载基准、运行智能体并计算评分。",
            lease_expires_at=time() + _LEASE_SECONDS,
        ):
            return
        with tempfile.TemporaryDirectory(prefix="a2e-run-") as work:
            result_file = Path(work) / "result.json"
            args = [
                f"--dataset={req.dataset}",
                f"--agent={req.agent}",
                f"--n={req.n}",
                f"--result-file={result_file}",
            ]
            if req.domain:
                args.append(f"--domain={req.domain}")
            if req.model:
                args.append(f"--model={req.model}")
            overrides = {}
            if req.api_base:
                overrides["OPENAI_API_BASE"] = req.api_base
            if req.api_key:
                overrides["OPENAI_API_KEY"] = req.api_key

            if not await _run_process(db, job_id, args, overrides):
                return
            result = json.loads(result_file.read_text(encoding="utf-8"))

        await _update_active(
            db, job_id,
            status="error" if result["error"] else "done",
            message=result["error"] or "实验已完成。",
            experiment_id=result["experiment_id"],
        )
    except RuntimeError as exc:
        await _update_active(db, job_id, status="error", message=str(exc))
    except Exception:
        logger.exception("Experiment job %s failed", job_id)
        await _update_active(
            db, job_id, status="error", message="无法读取评测运行器返回的实验结果。"
        )
