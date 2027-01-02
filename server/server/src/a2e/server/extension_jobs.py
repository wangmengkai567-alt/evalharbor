"""Durable, run-scoped extension evaluation with conditional annotation writes."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from time import time
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from strawberry.relay import GlobalID

from a2e.db.models import Experiment, ExperimentRun, ExperimentRunAnnotation, ExtensionJob
from a2e.server.extension_plans import EvaluationRequest, Plan, prepare, runtime
from a2e.server.model_profiles import Decrypt, ProfileAccess
from a2e.server.types import DbSessionFactory

logger = logging.getLogger(__name__)
LEASE = 90
_UNFINISHED = ("pending", "running", "cancelling")


def view(job: ExtensionJob) -> dict[str, Any]:
    return {
        "id": job.id, "parent_id": job.parent_id,
        "experiment_id": str(GlobalID("Experiment", str(job.experiment_id))),
        "status": job.status, "message": job.message, "selection": job.selection,
        "progress": job.progress, "created_at": job.created_at,
    }


async def expire_evaluation_jobs(session: AsyncSession, experiment_id: int | None = None) -> None:
    statement = update(ExtensionJob).where(
        ExtensionJob.status.in_(_UNFINISHED), ExtensionJob.lease_expires_at <= time(),
    )
    if experiment_id is not None:
        statement = statement.where(ExtensionJob.experiment_id == experiment_id)
    await session.execute(statement.values(
        status="interrupted", active_experiment=None, message="服务中断，已保存的评分保留。",
    ))


async def latest(
    db: DbSessionFactory, eid: int, job_id: str | None,
) -> dict[str, Any] | None:
    query = select(ExtensionJob).where(ExtensionJob.experiment_id == eid)
    if job_id:
        query = query.where(ExtensionJob.id == job_id)
    async with db() as session:
        job = await session.scalar(query.order_by(ExtensionJob.created_at.desc()).limit(1))
        if not job:
            if job_id:
                raise HTTPException(404, "找不到该实验的评测任务。")
            return None
        if job.status in _UNFINISHED and job.lease_expires_at <= time():
            await expire_evaluation_jobs(session, eid)
            await session.refresh(job)
        return view(job)


def check_confirmation(plan: Plan, request: EvaluationRequest) -> None:
    if plan.preview["preview_id"] != request.preview_id:
        raise HTTPException(409, "评测范围已变化，请重新预览。")
    if plan.preview["needs_judge"] and not plan.judge:
        raise HTTPException(422, "请选择可用的裁判模型。")
    if plan.preview["partial"] and not request.confirm_partial:
        raise HTTPException(422, "请确认仅评测已记录的运行。")
    if request.force and not request.confirm_overwrite:
        raise HTTPException(422, "请确认强制重算范围。")


def progress_for(plan: Plan | None) -> dict[str, Any]:
    return {
        "preview": plan.preview if plan else None, "written": 0, "failed": 0,
        "skipped": plan.preview["skipped"] if plan else 0,
        "errors": [], "unscored": 0, "notes": [],
    }


def _active(job_id: str) -> Any:
    return update(ExtensionJob).where(
        ExtensionJob.id == job_id, ExtensionJob.active_experiment.is_not(None),
        ExtensionJob.lease_expires_at > time(),
    ).values(lease_expires_at=time() + LEASE)


async def _update(db: DbSessionFactory, job_id: str, **values: Any) -> bool:
    async with db() as session:
        return bool(await session.scalar(
            _active(job_id).values(**values).returning(ExtensionJob.id)
        ))


async def _save(
    db: DbSessionFactory, job: ExtensionJob, plan: Plan, uid: int, name: str,
    result: dict[str, Any], kind: str, started: datetime, progress: dict[str, Any],
) -> None:
    # No exceptions, raw judge responses or API credentials enter the job record.
    text = str(result.get("explanation") or "")[:2000]
    label = str(result.get("label") or "")[:200]
    if plan.judge:
        text = text.replace(plan.judge.key, "[redacted]")
        label = label.replace(plan.judge.key, "[redacted]")
    values = {
        "annotator_kind": "CODE" if kind == "code" else "LLM",
        "score": result.get("score"), "label": label or None, "explanation": text,
        "metadata_": {**(result.get("metadata", {}) if plan.primary else {}),
                      "extension_job": job.id, "kind": kind,
                      "judge": plan.preview["judge"] if kind == "judge" else None},
        "error": None, "trace_id": None,
        "start_time": started, "end_time": datetime.now(timezone.utc),
    }
    async with db() as session:
        # Claim this write in the same transaction as the annotation.
        if not await session.scalar(_active(job.id).where(ExtensionJob.status == "running").values(
            progress={**progress, "written": progress["written"] + 1},
        ).returning(ExtensionJob.id)):
            raise asyncio.CancelledError
        experiment = await session.get(Experiment, job.experiment_id)
        run = await session.get(ExperimentRun, uid)
        if (not experiment or not run or run.experiment_id != job.experiment_id
                or (name == experiment.metadata_.get("primary_metric")) != plan.primary):
            raise ValueError("评分目标已变化")
        old = plan.runs[uid]["existing"].get(name)
        annotation = ExperimentRunAnnotation
        if old:
            changed = await session.scalar(update(annotation).where(
                annotation.experiment_run_id == uid, annotation.name == name,
                annotation.id == old[0], annotation.end_time == old[1],
            ).values(**values).returning(annotation.id))
            if not changed:
                raise ValueError("已有结果发生变化")
        else:
            session.add(annotation(experiment_run_id=uid, name=name, **values))
    progress["written"] += 1


class EvaluationTasks:
    def __init__(self, db: DbSessionFactory, decrypt: Decrypt | None) -> None:
        self.db = db
        self.decrypt = decrypt
        self.tasks: set[asyncio.Task[None]] = set()
        self.slots = asyncio.Semaphore(4)

    async def submit(
        self, eid: int, choice: EvaluationRequest, plan: Plan | None = None,
        *, owner_id: str | None = None, parent_id: str | None = None,
        job_id: str | None = None,
    ) -> dict[str, Any]:
        job = ExtensionJob(
            id=job_id or uuid4().hex, experiment_id=eid, active_experiment=eid,
            parent_id=parent_id or choice.retry_of, owner_id=owner_id,
            created_at=datetime.now(timezone.utc), status="running", message="正在评测",
            selection={"primary": True} if plan and plan.primary else
            choice.model_dump(exclude={"preview_id"}),
            progress=progress_for(plan), lease_expires_at=time() + LEASE,
        )
        try:
            async with self.db() as session:
                await expire_evaluation_jobs(session, eid)
                if not job.parent_id:
                    from a2e.db.models import BenchmarkRunJob

                    job.parent_id = await session.scalar(select(BenchmarkRunJob.id).where(
                        BenchmarkRunJob.experiment_id == str(GlobalID("Experiment", str(eid))),
                    ))
                session.add(job)
                await session.flush()
                result = view(job)
        except IntegrityError as exc:
            raise HTTPException(409, "该实验已有扩展评测在执行，请查看任务进度。") from exc
        task = asyncio.create_task(self._run(job, choice, plan))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return result

    async def stop(self) -> None:
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)

    async def _heartbeat(self, job_id: str) -> None:
        while True:
            await asyncio.sleep(20)
            if not await _update(self.db, job_id):
                return

    async def _run(self, job: ExtensionJob, choice: EvaluationRequest, plan: Plan | None) -> None:
        beat = asyncio.create_task(self._heartbeat(job.id))
        status, message = "error", "任务中断，请补评缺失项。"
        try:
            if plan is None:
                access = ProfileAccess(int(job.owner_id) if job.owner_id else None, self.decrypt)
                plan = await prepare(self.db, job.experiment_id, choice, access=access)
                if plan.preview["partial"]:
                    raise HTTPException(409, "主实验部分完成，请确认可用范围后手动补评。")
                if plan.preview["needs_judge"] and not plan.judge:
                    raise HTTPException(422, "缺少裁判配置，请重新选择。")
            progress = progress_for(plan)
            await _update(self.db, job.id, progress=progress)
            await self._execute(job, plan, progress)
            if progress["failed"]:
                message = "部分指标失败，原有结果已保留。"
            else:
                status = "done"
                message = "评测结束。" if plan.targets else "没有需要计算的指标。"
        except HTTPException as exc:
            message = str(exc.detail)
        except Exception as exc:
            logger.warning("Extension job %s failed (%s)", job.id, type(exc).__name__)
            message = "无法完成扩展评测，请核对指标依赖和实验记录。"
        except asyncio.CancelledError:
            status, message = "interrupted", "服务停止，评测已中断。"
            raise
        finally:
            beat.cancel()
            await asyncio.gather(beat, return_exceptions=True)
            async with self.db() as session:
                finished = await session.scalar(_active(job.id).where(
                    ExtensionJob.status == "running",
                ).values(status=status, message=message, active_experiment=None).returning(
                    ExtensionJob.id,
                ))
                if not finished:
                    await session.execute(_active(job.id).where(
                        ExtensionJob.status == "cancelling",
                    ).values(status="cancelled", message="已取消，已写入的评分保留。",
                             active_experiment=None))

    async def _running(self, job_id: str) -> bool:
        async with self.db() as session:
            return bool(await session.scalar(select(ExtensionJob.id).where(
                ExtensionJob.id == job_id, ExtensionJob.status == "running",
                ExtensionJob.lease_expires_at > time(),
            )))

    async def _execute(self, job: ExtensionJob, plan: Plan, progress: dict[str, Any]) -> None:
        engine = runtime()
        kinds = {m["name"]: m["kind"] for m in plan.preview["metrics"]}
        judge = None
        judge_error = False
        if plan.preview["needs_judge"] and not plan.primary:
            try:
                judge = await asyncio.to_thread(engine.make_judge, plan.judge)
            except Exception:
                judge_error = True

        async def compute(uid: int, name: str) -> tuple[str, dict[str, Any]]:
            run = plan.runs[uid]
            async with self.slots:
                if not await self._running(job.id):
                    return "cancelled", {}
                try:
                    if plan.primary:
                        from a2e.server.primary_grading import grade

                        return "numeric", await grade(plan, run)
                    if kinds[name] == "judge" and judge_error:
                        return "error", {}
                    return await asyncio.to_thread(
                        engine.evaluate, name, run, plan.spans.get(run["trace_id"], []),
                        plan.benchmark, judge if kinds[name] == "judge" else None,
                    )
                except Exception as exc:
                    logger.warning("Extension %s %s failed (%s)", job.id, name, type(exc).__name__)
                    return "error", {}

        for offset in range(0, len(plan.targets), 4):
            batch = plan.targets[offset:offset + 4]
            started = datetime.now(timezone.utc)
            results = await asyncio.gather(*(compute(*pair) for pair in batch))
            if not await self._running(job.id):
                return
            for (uid, name), (state, result) in zip(batch, results):
                run = plan.runs[uid]
                detail = {
                    "run": uid, "name": name, "example": run["example"]["id"],
                    "repetition": run["repetition"],
                }
                kind = kinds[name]
                reason = {"judge": "裁判请求失败或返回无效评分", "jev": "Jev 请求或评分失败",
                          "code": "指标计算失败"}[kind]
                if state in engine.VALID:
                    try:
                        await _save(self.db, job, plan, uid, name, result, kind, started, progress)
                        continue
                    except Exception as exc:
                        logger.warning("Extension write %s failed (%s)", job.id, type(exc).__name__)
                        reason = "写入失败或原结果已变化"
                if state == "unscored":
                    progress["unscored"] += 1
                    progress["skipped"] += 1
                    if len(progress["notes"]) < 50:
                        progress["notes"].append({**detail, "reason": "证据不足或指标不适用"})
                else:
                    progress["failed"] += 1
                    progress["errors"].append({**detail, "reason": reason})
            if not await _update(self.db, job.id, progress=progress):
                return
