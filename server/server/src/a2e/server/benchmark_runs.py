"""Own workspace benchmark execution and its durable submission state."""

from __future__ import annotations

import asyncio
import json
import logging
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timezone
from hashlib import sha256
from pathlib import Path
from time import time
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from strawberry.relay import GlobalID

from a2e.datetime_utils import normalize_datetime
from a2e.db.insertion.helpers import OnConflict, insert_on_conflict
from a2e.db.models import BenchmarkRunJob, DatasetVersion, Experiment
from a2e.server.api.types.node import from_global_id_with_expected_type
from a2e.server.benchmark_commands import (
    ExperimentCommand,
    ExperimentRunRequest,
    GeneratedRunRequest,
)
from a2e.server.benchmark_outcomes import MESSAGES, classify, experiment_outcome
from a2e.server.benchmark_process import RunnerError, run_process
from a2e.server.experiments.utils import experiment_key
from a2e.server.extension_jobs import EvaluationTasks
from a2e.server.extension_plans import EvaluationRequest
from a2e.server.model_profiles import Decrypt
from a2e.server.types import DbSessionFactory

logger = logging.getLogger(__name__)

_ACTIVE = ("pending", "running")
_UNFINISHED = (*_ACTIVE, "cancelling")
_MAX_CONCURRENT_JOBS = 2
_JOB_TIMEOUT_SECONDS = 6 * 60 * 60
_HEARTBEAT_SECONDS = 4
_LEASE_SECONDS = 18
_INTERRUPTED_MESSAGE = "服务停止，实验已中断。可以重新发起实验。"


def serialize_job(job: BenchmarkRunJob) -> dict[str, Any]:
    outcome = job.outcome
    if outcome is None and job.status not in _UNFINISHED:
        outcome = "interrupted" if job.status == "interrupted" else "unknown"
    return {
        "id": job.id, "kind": "experiment", "parent_id": job.parent_id,
        "dataset": job.dataset,
        "version_id": job.dataset_version_id,
        "agent": job.agent,
        "n": job.n,
        "status": job.status,
        "outcome": outcome,
        "summary": job.summary,
        "snapshot": job.snapshot,
        "message": job.message,
        "created_at": normalize_datetime(job.created_at, timezone.utc),
        "experiment_id": job.experiment_id,
        "experiment_url": f"/?experimentId={job.experiment_id}" if job.experiment_id else None,
    }


async def register_job(
    db: DbSessionFactory, job_id: str, configuration: ExperimentRunRequest,
    snapshot: dict[str, Any] | None = None, *, owner_id: str | None = None,
    parent_id: str | None = None,
) -> tuple[BenchmarkRunJob, bool]:
    # Unset advanced options must not change the fingerprint of pre-preview requests.
    optional = {
        "extensions", "project_name", "sample_seed", "task_ids", "exclude_categories",
        "concurrency",
        "timeout", "run_deadline", "max_turns", "max_tokens", "llm_timeout",
    }
    omitted = {key for key in optional if getattr(configuration, key, None) in (None, [])}
    if isinstance(configuration, GeneratedRunRequest) and not configuration.use_agent_dataset:
        omitted.add("use_agent_dataset")
    payload = configuration.model_dump_json(exclude=omitted)
    if parent_id or owner_id:
        payload = json.dumps([payload, owner_id, parent_id, snapshot if parent_id else None])
    fingerprint = sha256(payload.encode()).hexdigest()
    statement = insert_on_conflict(
        {
            "id": job_id,
            "request_fingerprint": fingerprint,
            "parent_id": parent_id, "owner_id": owner_id,
            "snapshot": snapshot,
            "dataset": configuration.dataset,
            "dataset_version_id": (
                configuration.version_id if isinstance(configuration, GeneratedRunRequest) else None
            ),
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


async def expire_benchmark_jobs(session: AsyncSession, job_id: str | None = None) -> None:
    statement = update(BenchmarkRunJob).where(
        BenchmarkRunJob.status.in_(_UNFINISHED), BenchmarkRunJob.lease_expires_at <= time(),
    )
    if job_id is not None:
        statement = statement.where(BenchmarkRunJob.id == job_id)
    await session.execute(
        statement.values(status="interrupted", outcome="interrupted", message=_INTERRUPTED_MESSAGE)
    )


async def get_benchmark_job(db: DbSessionFactory, job_id: str) -> BenchmarkRunJob:
    async with db() as session:
        job = await session.get_one(BenchmarkRunJob, job_id)
        if job.status in _UNFINISHED and job.lease_expires_at <= time():
            await expire_benchmark_jobs(session, job_id)
            await session.refresh(job)
        return job


async def recent_benchmark_jobs(db: DbSessionFactory, limit: int | None) -> list[BenchmarkRunJob]:
    query = select(BenchmarkRunJob).order_by(
        BenchmarkRunJob.created_at.desc(), BenchmarkRunJob.id.desc()
    )
    if limit is not None:
        # Keep unfinished jobs visible even when they are older than the recent-job limit.
        recent = query.with_only_columns(BenchmarkRunJob.id).limit(limit)
        query = query.where(
            BenchmarkRunJob.id.in_(recent) | BenchmarkRunJob.status.in_(_UNFINISHED)
        )
    async with db() as session:
        jobs = list(await session.scalars(query))
        now = time()
        if any(job.status in _UNFINISHED and job.lease_expires_at <= now for job in jobs):
            await expire_benchmark_jobs(session)
            jobs = list(await session.scalars(query.execution_options(populate_existing=True)))
        return jobs


async def _update_active(db: DbSessionFactory, job_id: str, **values: Any) -> bool:
    async with db() as session:
        updated = await session.scalar(
            update(BenchmarkRunJob)
            .where(
                BenchmarkRunJob.id == job_id,
                BenchmarkRunJob.status.in_(_ACTIVE),
                BenchmarkRunJob.lease_expires_at > time(),
            )
            .values(**values)
            .returning(BenchmarkRunJob.id)
        )
        return updated is not None


class BenchmarkRunTasks:
    def __init__(self, db: DbSessionFactory, decrypt: Decrypt | None) -> None:
        self._db = db
        self.evaluations = EvaluationTasks(db, decrypt)
        self._slots = asyncio.Semaphore(_MAX_CONCURRENT_JOBS)
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._wake: dict[str, asyncio.Event] = {}

    def wake(self, job_id: str) -> None:
        if event := self._wake.get(job_id):
            event.set()

    def start(self, job_id: str, command: ExperimentCommand) -> None:
        self._wake[job_id] = asyncio.Event()
        task = asyncio.create_task(self._execute(job_id, command))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job_id, None))

    async def _execute(self, job_id: str, command: ExperimentCommand) -> None:
        try:
            await _execute_job(self._db, job_id, command, self._slots, self._wake[job_id])
        finally:
            self._wake.pop(job_id, None)
        if not (options := command.snapshot.get("extensions")):
            return
        job = await get_benchmark_job(self._db, job_id)
        if job.status != "done" or job.outcome != "complete" or not job.experiment_id:
            return
        try:
            await self.evaluations.submit(
                experiment_key(job.experiment_id),
                EvaluationRequest.model_validate(options["selection"]),
                parent_id=job.id, owner_id=job.owner_id,
            )
        except Exception as exc:
            logger.warning("Auto evaluation for %s failed (%s)", job_id, type(exc).__name__)
            async with self._db() as session:
                await session.execute(update(BenchmarkRunJob).where(
                    BenchmarkRunJob.id == job_id,
                ).values(message="主实验已完成，自动评测未启动，请在评估分析中补评。"))

    async def stop(self) -> None:
        active = tuple(self._tasks.items())
        for _, task in active:
            task.cancel()
        await asyncio.gather(*(task for _, task in active), return_exceptions=True)
        await self.evaluations.stop()
        for job_id, _ in active:
            await _update_active(
                self._db, job_id, status="interrupted", outcome="interrupted",
                message=_INTERRUPTED_MESSAGE,
            )


@asynccontextmanager
async def benchmark_run_tasks(
    db: DbSessionFactory, decrypt: Decrypt | None,
) -> AsyncIterator[BenchmarkRunTasks]:
    runs = BenchmarkRunTasks(db, decrypt)
    try:
        yield runs
    finally:
        await runs.stop()


class VersionError(RunnerError):
    """The result cannot safely be associated with the selected version."""


async def _run_with_slot(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand,
    slots: asyncio.Semaphore, result_file: Path,
) -> None:
    async with slots:
        if not await _update_active(
            db, job_id, status="running", message="正在加载测试用例、运行智能体并计算评分。",
            lease_expires_at=time() + _LEASE_SECONDS,
        ):
            return
        await asyncio.wait_for(
            run_process(job_id, command, result_file), timeout=_JOB_TIMEOUT_SECONDS
        )


def _read_result(path: Path, command: ExperimentCommand) -> dict[str, Any]:
    result = json.loads(path.read_text(encoding="utf-8"))
    if command.version_id is not None:
        actual = result.get("dataset_version_id")
        if not actual:
            raise VersionError("自建实验结果缺少测试集版本，无法关联结果。")
        if actual != command.version_id:
            # Never include arbitrary result-file contents in a job message.
            try:
                number = from_global_id_with_expected_type(
                    GlobalID.from_id(actual), "DatasetVersion"
                )
            except (TypeError, ValueError) as exc:
                raise VersionError("实验返回的测试集版本无效，与提交版本不一致。") from exc
            raise VersionError(f"实验返回的版本 #{number} 与提交版本不一致。")
    if not isinstance(result.get("experiment_id"), str) or not result["experiment_id"]:
        raise RunnerError("实验结果缺少实验编号。")
    return result


async def _verified_result(
    db: DbSessionFactory, path: Path, command: ExperimentCommand
) -> dict[str, Any]:
    result = _read_result(path, command)
    if command.version_id is None:
        return result
    try:
        row_id = from_global_id_with_expected_type(
            GlobalID.from_id(result["experiment_id"]), "Experiment"
        )
    except ValueError as exc:
        raise RunnerError("实验结果的实验编号无效。") from exc
    # A version uniquely identifies its owning dataset, verified at submission.
    async with db() as session:
        version = await session.scalar(
            select(DatasetVersion.id)
            .join(Experiment, Experiment.dataset_version_id == DatasetVersion.id)
            .where(Experiment.id == row_id, Experiment.dataset_id == DatasetVersion.dataset_id)
        )
    if version is None:
        raise VersionError("无法核实已保存实验的测试集和版本，已取消结果关联。")
    if str(GlobalID("DatasetVersion", str(version))) != command.version_id:
        raise VersionError(f"已保存实验的版本 #{version} 与提交版本不一致。")
    return result


async def _execute_job(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand, slots: asyncio.Semaphore,
    wake: asyncio.Event,
) -> None:
    with tempfile.TemporaryDirectory(prefix="a2e-run-") as work:
        path = Path(work) / "result.json"
        worker = asyncio.create_task(_run_with_slot(db, job_id, command, slots, path))
        signal = asyncio.create_task(wake.wait())
        message = None
        try:
            # Renew pending jobs too. Only actual execution consumes the batch budget.
            experiment_id = None
            while not worker.done():
                done, _ = await asyncio.wait(
                    [worker, signal], timeout=_HEARTBEAT_SECONDS,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if signal in done:
                    return
                if not done and experiment_id is None and path.is_file():
                    # record_creation publishes the identity before the first run is saved.
                    experiment_id = (await _verified_result(db, path, command))["experiment_id"]
                if not done and not await _update_active(
                    db, job_id, lease_expires_at=time() + _LEASE_SECONDS,
                    experiment_id=experiment_id,
                ):
                    return
            worker.result()
            result = await _verified_result(db, path, command)
            summary = result["summary"]
            outcome = classify(summary)
            if (
                summary["recorded"] + summary["missing"] != summary["planned"]
                or summary["succeeded"] + summary["failed"] + summary["unknown"]
                != summary["recorded"]
                or not 0 <= summary["valid"] <= summary["persisted"] <= summary["recorded"]
            ):
                raise RunnerError("实验运行和评分数量不一致。")
            if outcome != result["outcome"] or bool(result["error"]) != (outcome != "complete"):
                raise RunnerError("实验结果与运行摘要不一致。")
            await _update_active(
                db, job_id, status="done" if outcome == "complete" else "error",
                outcome=outcome, summary=summary, message=MESSAGES[outcome],
                snapshot={
                    **command.snapshot, "actual_version_id": result.get("dataset_version_id"),
                },
                experiment_id=result["experiment_id"],
            )
            return
        except asyncio.CancelledError:
            await _finish_failure(db, job_id, command, path, _INTERRUPTED_MESSAGE, "interrupted")
            raise
        except TimeoutError:
            message = "实验超过批次时间限制，已停止执行。"
        except RunnerError as exc:
            message = str(exc)
        except Exception as exc:
            logger.warning("Experiment job %s failed (%s)", job_id, type(exc).__name__)
            message = "无法核对评测运行器返回的实验结果。"
        finally:
            signal.cancel()
            if not worker.done():
                worker.cancel()
            await asyncio.gather(worker, signal, return_exceptions=True)
            if message:
                await _finish_failure(db, job_id, command, path, message, "unknown")
            await _settle_cancel(db, job_id, command, path, worker)


async def _finish_failure(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand, path: Path,
    message: str, outcome: str,
) -> None:
    experiment_id = None
    try:
        experiment_id = (await _verified_result(db, path, command))["experiment_id"]
    except VersionError as exc:
        message = str(exc)
    except (OSError, ValueError, RunnerError, AttributeError):
        pass
    await _update_active(
        db, job_id, status="interrupted" if outcome == "interrupted" else "error",
        outcome=outcome, message=message, experiment_id=experiment_id,
    )


async def _settle_cancel(
    db: DbSessionFactory, job_id: str, command: ExperimentCommand, path: Path,
    worker: asyncio.Task[None],
) -> None:
    job = await get_benchmark_job(db, job_id)
    if job.status != "cancelling":
        return
    eid = job.experiment_id
    if path.exists():
        try:
            eid = (await _verified_result(db, path, command))["experiment_id"]
        except (OSError, ValueError, RunnerError):
            pass
    outcome = await experiment_outcome(db, experiment_key(eid)) if eid else None
    snapshot = dict(job.snapshot or {})
    if outcome:
        snapshot["actual_version_id"] = outcome["dataset_version_id"]
    failed = not worker.cancelled() and worker.exception() is not None
    async with db() as session:
        await session.execute(update(BenchmarkRunJob).where(
            BenchmarkRunJob.id == job_id, BenchmarkRunJob.status == "cancelling",
        ).values(
            status="interrupted" if failed else "cancelled",
            message="停止时发生异常，请核查资源。" if failed else "已取消，已保存结果保留。",
            experiment_id=eid, snapshot=snapshot,
            outcome=outcome["outcome"] if outcome else "unknown",
            summary=outcome["summary"] if outcome else None,
        ))
