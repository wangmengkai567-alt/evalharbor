"""Plan Web grades from immutable examples and the actual recorded repetitions."""

from __future__ import annotations

import asyncio
import json
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import cache
from hashlib import sha256
from importlib import import_module
from pathlib import Path
from types import ModuleType
from typing import Any

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select
from strawberry.relay import GlobalID

from a2e.db.models import BenchmarkRunJob, Dataset, ExperimentRun, ExtensionJob, Span, Trace
from a2e.server.benchmark_commands import ExtensionSelection
from a2e.server.benchmark_outcomes import experiment_stats
from a2e.server.model_profiles import ProfileAccess, ResolvedProfile, resolve_profile, snapshot
from a2e.server.types import DbSessionFactory


@cache
def runtime() -> ModuleType:
    # Same package root as eval/scripts/run_eval.py. Keep heavy judge imports off startup.
    root = str(Path(__file__).resolve().parents[5] / "eval")
    if root not in sys.path:
        sys.path.append(root)
    return import_module("core.web_evaluation")


class EvaluationRequest(ExtensionSelection):
    force: bool = False
    retry_of: str | None = Field(None, pattern="^[0-9a-f]{32}$")
    confirm_partial: bool = False
    confirm_overwrite: bool = False
    preview_id: str | None = None


async def selection_info(
    db: DbSessionFactory, choice: ExtensionSelection, benchmark: str, *, access: ProfileAccess,
) -> tuple[dict[str, Any], ResolvedProfile | None]:
    engine = await asyncio.to_thread(runtime)
    try:
        names = engine.expand(choice.groups, choice.metrics)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    judge = None
    if choice.judge_profile:
        judge = await resolve_profile(db, choice.judge_profile, "judge", access=access)
    return {
        "metrics": engine.specs(names, benchmark),
        "jev_configured": access.owner_id is None and engine.catalog()["jev_configured"],
        "judge": snapshot(judge.profile) if judge else None,
    }, judge


async def automatic_preview(
    db: DbSessionFactory, choice: ExtensionSelection, benchmark: str, count: int,
    primary: str | None, *, access: ProfileAccess,
) -> dict[str, Any]:
    info, judge = await selection_info(db, choice, benchmark, access=access)
    for metric in info["metrics"]:
        if metric["name"] == primary:
            metric["blocked"] = "保留主评分"
        elif metric["kind"] == "jev" and not info["jev_configured"]:
            metric["blocked"] = "缺少 Jev 凭据"
    if any(m["kind"] == "judge" and "blocked" not in m for m in info["metrics"]) and not judge:
        raise HTTPException(422, "自动扩展评测需要选择独立的裁判配置。")
    return {**info, "selection": choice.model_dump(), "run_limit": count}


@dataclass
class Plan:
    preview: dict[str, Any]
    judge: ResolvedProfile | None
    benchmark: str
    runs: dict[int, dict[str, Any]]
    spans: dict[str, list[dict[str, Any]]]
    targets: list[tuple[int, str]]
    primary: bool = False


async def _load(db: DbSessionFactory, eid: int, selection: EvaluationRequest) -> dict[str, Any]:
    from a2e.server.api.routers.v1.experiments import _get_experiment_runs_and_revisions

    async with db() as session:
        experiment, rows = await _get_experiment_runs_and_revisions(session, eid)
        record = (await experiment_stats(session, [experiment]))[eid]
        stats = record.result
        retry = None
        if selection.retry_of:
            source = await session.get(ExtensionJob, selection.retry_of)
            if (not source or source.experiment_id != eid or source.status != "error"
                    or source.selection.get("primary")):
                raise HTTPException(422, "请指定当前实验中失败的扩展评测任务。")
            retry = {(x["run"], x["name"]) for x in source.progress["errors"]}
            if not retry or selection.force != source.selection["force"]:
                raise HTTPException(422, "重试必须沿用原重算方式且有明确失败项。")
        benchmark = experiment.metadata_.get("dataset") or await session.scalar(
            select(Dataset.name).where(Dataset.id == experiment.dataset_id)
        )
        running = await session.scalar(select(BenchmarkRunJob.id).where(
            BenchmarkRunJob.experiment_id == str(GlobalID("Experiment", str(eid))),
            BenchmarkRunJob.status.in_(("pending", "running", "cancelling")),
        ))
        if running:
            raise HTTPException(409, "实验仍在进行，请等待主实验结束。")
        runs = {}
        annotations = []
        for run, revision, in_plan in rows:
            if not in_plan:
                continue
            rid = str(GlobalID("ExperimentRun", str(run.id)))
            runs[run.id] = {
                "id": rid, "trace_id": run.trace_id, "error": run.error,
                "needs_primary": run.id in record.runs and record.runs[run.id].succeeded
                and record.runs[run.id].primary is None,
                "repetition": run.repetition_number, "output": run.output.get("task_output") or {},
                "example": {
                    "id": str(GlobalID("DatasetExample", str(run.dataset_example_id))),
                    "input": revision.input, "output": revision.output,
                    "metadata": revision.metadata_,
                },
                "existing": {a.name: (a.id, a.end_time) for a in run.annotations},
            }
            for a in run.annotations:
                annotations.append({
                    "experiment_run_id": rid, "name": a.name, "error": a.error,
                    "result": {"score": a.score, "label": a.label}, "metadata": a.metadata_,
                })
    if not runs:
        raise HTTPException(422, "没有已记录的计划内运行。")
    return dict(stats=stats, benchmark=benchmark, runs=runs, annotations=annotations, retry=retry)


async def _spans(db: DbSessionFactory, eid: int) -> dict[str, list[dict[str, Any]]]:
    query = (
        select(Trace.trace_id, Span.span_id, Span.name, Span.span_kind, Span.attributes,
               Span.start_time, Span.end_time, Span.llm_token_count_prompt,
               Span.llm_token_count_completion)
        .join(Span, Span.trace_rowid == Trace.id)
        .where(Trace.trace_id.in_(select(ExperimentRun.trace_id).where(
            ExperimentRun.experiment_id == eid,
        )))
        .order_by(Span.start_time, Span.id)
    )
    grouped = defaultdict(list)
    async with db() as session:
        for row in (await session.execute(query)).mappings():
            grouped[row["trace_id"]].append(dict(
                row, start_time=row["start_time"].isoformat(), end_time=row["end_time"].isoformat(),
            ))
    return {key: runtime().evidence(rows) for key, rows in grouped.items()}


def _plan(
    eid: int, choice: EvaluationRequest, info: dict[str, Any], judge: ResolvedProfile | None,
    spans: dict[str, list[dict[str, Any]]], *, stats: Any, benchmark: str,
    runs: dict[int, dict[str, Any]], annotations: list[dict[str, Any]],
    retry: set[tuple[int, str]] | None,
) -> Plan:
    engine = runtime()
    done = engine.completed({"task_runs": list(runs.values()), "evaluation_runs": annotations})
    targets = []
    for spec in info["metrics"]:
        name = spec["name"]
        reasons: Counter[str] = Counter()
        applicable = existing = overwrite = 0
        for uid, run in runs.items():
            if retry is not None and (uid, name) not in retry:
                continue
            if name == stats.metric:
                reasons["保留主评分"] += 1
                continue
            if not stats.metric and name in run["existing"]:
                reasons["历史记录未声明主评分，保护已有结果"] += 1
                continue
            if not choice.force and name in done.get(run["id"], ()):
                existing += 1
                continue
            reason = engine.unavailable(name, run, spans.get(run["trace_id"], []))
            if not reason and spec["kind"] == "jev" and not info["jev_configured"]:
                reason = "缺少 Jev 专用凭据"
            if reason:
                reasons[reason] += 1
                continue
            applicable += 1
            overwrite += int(name in run["existing"])
            targets.append((uid, name))
        spec.update(applicable=applicable, existing=existing, overwrite=overwrite, reasons=reasons)
    skipped = sum(m["existing"] + sum(m["reasons"].values()) for m in info["metrics"])
    info.update(
        planned=len(targets) + skipped, skipped=skipped, runs=len(runs), expected=stats.planned,
        partial=bool(stats.missing or stats.failed or stats.unknown or stats.unexpected
                     or stats.duplicates or stats.valid < stats.planned),
        primary=stats.metric, revision=stats.revision,
        needs_judge=any(m["kind"] == "judge" and m["applicable"] for m in info["metrics"]),
        overwrite=sum(m["overwrite"] for m in info["metrics"]),
    )
    scope = [eid, choice.force, choice.retry_of, info, targets]
    info["preview_id"] = sha256(json.dumps(scope, sort_keys=True).encode()).hexdigest()
    return Plan(info, judge, benchmark, runs, spans, targets)


async def prepare(
    db: DbSessionFactory, eid: int, choice: EvaluationRequest, *, access: ProfileAccess,
) -> Plan:
    data = await _load(db, eid, choice)
    info, judge = await selection_info(db, choice, data["benchmark"], access=access)
    spans = await _spans(db, eid) if any(m["spans"] for m in info["metrics"]) else {}
    return await asyncio.to_thread(_plan, eid, choice, info, judge, spans, **data)
