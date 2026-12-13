"""Reconcile primary annotations against the immutable experiment snapshot."""

from math import isfinite
from typing import Any

from sqlalchemy import and_, select
from strawberry.relay import GlobalID

from a2e.db.models import (
    Experiment,
    ExperimentDatasetExample,
    ExperimentRun,
    ExperimentRunAnnotation,
)
from a2e.server.types import DbSessionFactory

MESSAGES = {
    "complete": "实验已完成。",
    "partial": "实验部分完成，请核对未成功的运行和计划差异。",
    "grading_partial": "部分主评分无效或未保存，可仅重新评分。",
    "grading_failed": "没有有效的已保存主评分，请检查评分和写入错误。",
    "execution_failed": "没有成功执行的样本，请检查运行错误。",
    "unknown": "无法核定实验完整性。",
}


def _valid(score: float | None, label: str | None, error: str | None, metadata: dict) -> bool:
    return (
        isinstance(score, (float, int))
        and not isinstance(score, bool)
        and isfinite(score)
        and not error
        and not metadata.get("grader_error")
        and (label or "").strip().lower()
        not in {"ungraded", "unscored", "unsupported", "not_applicable", "error"}
    )


def classify(summary: dict[str, Any]) -> str:
    planned = summary["planned"]
    if not planned or not summary["metric"]:
        return "unknown"
    if not summary["succeeded"] and summary["failed"]:
        return "execution_failed"
    if summary["missing"] or summary["duplicates"] or summary["unexpected"]:
        return "partial"
    if not summary["succeeded"]:
        return "unknown"
    if summary["succeeded"] != planned:
        return "partial"
    if summary["valid"] == planned:
        return "complete"
    return "grading_partial" if summary["valid"] else "grading_failed"


async def experiment_outcome(db: DbSessionFactory, experiment_id: int) -> dict[str, Any] | None:
    async with db() as session:
        experiment = await session.get(Experiment, experiment_id)
        if experiment is None:
            return None
        version_id = experiment.dataset_version_id
        metric = experiment.metadata_.get("primary_metric")
        if not isinstance(metric, str):
            metric = None
        examples = set(
            await session.scalars(
                select(ExperimentDatasetExample.dataset_example_id).where(
                    ExperimentDatasetExample.experiment_id == experiment_id
                )
            )
        )
        # Membership in the Cartesian product without allocating N * K keys.
        repetitions = experiment.repetitions
        planned = len(examples) * repetitions
        run, annotation = ExperimentRun, ExperimentRunAnnotation
        rows = await session.stream(
            select(
                run.dataset_example_id,
                run.repetition_number,
                run.error,
                run.output,
                annotation.id,
                annotation.score,
                annotation.label,
                annotation.error,
                annotation.metadata_,
            )
            .outerjoin(
                annotation, and_(annotation.experiment_run_id == run.id, annotation.name == metric)
            )
            .where(run.experiment_id == experiment_id)
            .execution_options(yield_per=100)
        )
        seen: set[tuple[int, int]] = set()
        duplicates = unexpected = succeeded = failed = calculated = persisted = valid = 0
        async for example, rep, error, payload, uid, score, label, grade_error, meta in rows:
            if example not in examples or not 1 <= rep <= repetitions:
                unexpected += 1
                continue
            if (example, rep) in seen:
                duplicates += 1
                continue
            seen.add((example, rep))
            output = payload.get("task_output")
            if not isinstance(output, dict):
                output = {}
            status = output.get("status")
            if (
                error
                or output.get("error")
                or status in ("error", "failed", "timeout", "max_turns", "cancelled")
            ):
                failed += 1
            elif status == "ok":
                succeeded += 1
            report = output.get("grade_report")
            if isinstance(report, dict):
                calculated += int(
                    _valid(
                        report.get("score"),
                        report.get("label"),
                        report.get("error"),
                        report.get("metadata") or {},
                    )
                )
            if uid is not None:
                persisted += 1
                valid += int(_valid(score, label, grade_error, meta or {}))

    summary = dict(
        metric=metric,
        planned=planned,
        recorded=len(seen),
        missing=planned - len(seen),
        duplicates=duplicates,
        unexpected=unexpected,
        succeeded=succeeded,
        failed=failed,
        unknown=len(seen) - succeeded - failed,
        calculated=calculated,
        persisted=persisted,
        valid=valid,
    )
    outcome = classify(summary)
    return {
        "experiment_id": str(GlobalID("Experiment", str(experiment_id))),
        "dataset_version_id": str(GlobalID("DatasetVersion", str(version_id))),
        "outcome": outcome,
        "summary": summary,
        "error": None if outcome == "complete" else MESSAGES[outcome],
    }
