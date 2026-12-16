"""Workspace job index. Keep execution status separate from result completeness."""

from datetime import timezone
from time import time
from typing import Any, Literal

from fastapi import HTTPException, Request
from sqlalchemy import func, literal, select, union_all, update
from strawberry.relay import GlobalID

from a2e.datetime_utils import normalize_datetime
from a2e.db.models import BenchmarkRunJob, Experiment, ExtensionJob
from a2e.server.authorization import is_admin
from a2e.server.bearer_auth import A2EUser
from a2e.server.benchmark_outcomes import classify, experiment_stats, job_summary
from a2e.server.benchmark_runs import _INTERRUPTED_MESSAGE, _UNFINISHED, serialize_job
from a2e.server.extension_jobs import experiment_key
from a2e.server.types import DbSessionFactory

Kind = Literal["experiment", "evaluation"]
Status = Literal["pending", "running", "cancelling", "cancelled", "done", "error", "interrupted"]


def owner(request: Request) -> str | None:
    if not request.app.state.authentication_enabled:
        return None
    user = request.user
    if not isinstance(user, A2EUser) or user.is_viewer:
        raise HTTPException(403, "当前账号没有任务操作权限。")
    return str(user.identity)


async def expire_jobs(db: DbSessionFactory) -> None:
    now = time()
    async with db() as session:
        for table, values in (
            (BenchmarkRunJob, dict(outcome="interrupted", message=_INTERRUPTED_MESSAGE)),
            (ExtensionJob, dict(active_experiment=None, message="服务中断，已保存的评分保留。")),
        ):
            await session.execute(
                update(table)
                .where(
                    table.status.in_(_UNFINISHED),
                    table.lease_expires_at <= now,
                )
                .values(status="interrupted", **values)
            )


async def find_job(db: DbSessionFactory, key: str) -> BenchmarkRunJob | ExtensionJob:
    await expire_jobs(db)
    async with db() as session:
        job = await session.get(BenchmarkRunJob, key) or await session.get(ExtensionJob, key)
        if not job:
            raise HTTPException(404, "未找到该任务。")
        return job


async def cancel(request: Request, key: str) -> dict[str, Any]:
    db = request.app.state.db
    user = owner(request)
    job = await find_job(db, key)
    if not is_admin(request) and (not job.owner_id or job.owner_id != user):
        raise HTTPException(403, "只能取消自己提交的任务。")
    table = type(job)
    async with db() as session:
        changed = await session.scalar(
            update(table)
            .where(
                table.id == key,
                table.status.in_(("pending", "running")),
                table.lease_expires_at > time(),
            )
            .values(status="cancelling", message="取消中，正在回收资源。")
            .returning(table.id)
        )
    if changed and isinstance(job, BenchmarkRunJob):
        request.state.benchmark_run_tasks.wake(key)
    return await detail(db, key)


async def detail(db: DbSessionFactory, key: str) -> dict[str, Any]:
    job = await find_job(db, key)
    return (await describe(db, [job]))[0]


async def describe(
    db: DbSessionFactory,
    jobs: list[BenchmarkRunJob | ExtensionJob],
) -> list[dict[str, Any]]:
    ids = [
        experiment_key(j.experiment_id) if isinstance(j, BenchmarkRunJob) else j.experiment_id
        for j in jobs
        if j.experiment_id
    ]
    async with db() as session:
        experiments = {
            e.id: e for e in await session.scalars(select(Experiment).where(Experiment.id.in_(ids)))
        }
        stats = await experiment_stats(session, list(experiments.values())) if experiments else {}
    rows = []
    for job in jobs:
        if isinstance(job, BenchmarkRunJob):
            row = serialize_job(job)
            eid = experiment_key(job.experiment_id) if job.experiment_id else None
        else:
            eid = job.experiment_id
            meta = experiments[eid].metadata_ if eid in experiments else {}
            progress = job.progress
            preview = progress["preview"] or {}
            row = dict(
                id=job.id,
                parent_id=job.parent_id,
                kind="evaluation",
                primary_only=bool(job.selection.get("primary")),
                issues=progress["errors"][:20],
                status=job.status,
                message=job.message,
                created_at=normalize_datetime(job.created_at, timezone.utc),
                dataset=meta.get("dataset") or "历史实验",
                agent=meta.get("agent") or "历史运行",
                version_id=meta.get("requested_dataset_version_id"),
                experiment_id=str(GlobalID("Experiment", str(eid))),
                progress={k: progress[k] for k in ("written", "failed", "skipped", "unscored")},
                planned=preview.get("planned"),
                metrics=[item["name"] for item in preview.get("metrics", [])],
            )
        if eid in stats:
            summary = job_summary(stats[eid].result)
            row["summary"] = {**(row.get("summary") or {}), **summary}
            row["integrity"] = classify(summary)
            row["actual_version_id"] = str(
                GlobalID(
                    "DatasetVersion",
                    str(experiments[eid].dataset_version_id),
                )
            )
        rows.append(row)
    return rows


async def page(
    db: DbSessionFactory,
    number: int,
    size: int,
    kind: Kind | None,
    status: Status | None,
) -> dict[str, Any]:
    await expire_jobs(db)
    parts = []
    for name, table in (("experiment", BenchmarkRunJob), ("evaluation", ExtensionJob)):
        query = select(table.id, table.created_at, literal(name).label("kind"))
        if status:
            query = query.where(table.status == status)
        parts.append(query)
    feed = union_all(*parts).subquery()
    query = select(feed)
    if kind:
        query = query.where(feed.c.kind == kind)
    async with db() as session:
        total = await session.scalar(select(func.count()).select_from(query.subquery()))
        keys = (
            await session.execute(
                query.order_by(
                    feed.c.created_at.desc(),
                    feed.c.id.desc(),
                )
                .offset((number - 1) * size)
                .limit(size)
            )
        ).all()
        found = {}
        for name, table in (("experiment", BenchmarkRunJob), ("evaluation", ExtensionJob)):
            ids = [k.id for k in keys if k.kind == name]
            if ids:
                for job in await session.scalars(select(table).where(table.id.in_(ids))):
                    found[name, job.id] = job
    jobs = [found[k.kind, k.id] for k in keys if (k.kind, k.id) in found]
    return {"jobs": await describe(db, jobs), "total": total, "page": number}
