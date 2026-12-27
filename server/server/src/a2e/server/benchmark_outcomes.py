"""Reconcile primary annotations against the immutable experiment snapshot."""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from hashlib import sha256
from itertools import chain
from math import isfinite
from statistics import fmean
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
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


def execution_failed(error: str | None, status: str | None, task_error: str | None) -> bool:
    return bool(error or task_error) or status in (
        "error", "failed", "timeout", "max_turns", "cancelled",
    )


def run_failed(run: ExperimentRun) -> bool:
    output = run.output.get("task_output")
    if not isinstance(output, dict):
        return bool(run.error)
    return execution_failed(run.error, output.get("status"), output.get("error"))


def export_output(run: ExperimentRun) -> Any:
    output = run.output["task_output"]
    if run_failed(run) and isinstance(output, dict) and "grade_report" in output:
        return {key: value for key, value in output.items() if key != "grade_report"}
    return output


def _valid(score: float | None, label: str | None, error: str | None, metadata: dict) -> bool:
    return (
        isinstance(score, (float, int))
        and not isinstance(score, bool)
        and isfinite(score)
        and not error
        and not metadata.get("grader_error")
        and metadata.get("invalid_score") is None
        and (label is None or isinstance(label, str))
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


@dataclass
class ScoreSummary:
    valid: int = 0
    errors: int = 0
    scored_examples: int = 0
    run_mean: float | None = None
    sample_mean: float | None = None


@dataclass
class ResultSummary:
    metric: str | None
    grading_version: str | None
    example_count: int
    planned: int
    snapshot: str
    recorded: int = 0
    missing: int = 0
    duplicates: int = 0
    unexpected: int = 0
    succeeded: int = 0
    failed: int = 0
    unknown: int = 0
    calculated: int = 0
    persisted: int = 0
    valid: int = 0
    succeeded_valid: int = 0
    conflicts: int = 0
    version_mismatches: int = 0
    recorded_versions: list[str] = field(default_factory=list)
    primary: ScoreSummary = field(default_factory=ScoreSummary)
    embedded: ScoreSummary = field(default_factory=ScoreSummary)
    metrics: dict[str, ScoreSummary] = field(default_factory=dict)
    revision: str = ""


class _Scores:
    def __init__(self) -> None:
        self.by_example: dict[int, list[float]] = defaultdict(list)
        self.errors = 0

    def add(
        self, example: int, score: Any, label: str | None, error: str | None, meta: dict
    ) -> float | None:
        if not isinstance(meta, dict):
            self.errors += 1
            return None
        if _valid(score, label, error, meta):
            self.by_example[example].append(score)
            return score
        if (
            error
            or meta.get("grader_error")
            or meta.get("invalid_score") is not None
            or (
                label is not None
                and (not isinstance(label, str) or label.strip().lower() == "error")
            )
            or (isinstance(score, float) and not isfinite(score))
        ):
            self.errors += 1
        return None

    def summary(self) -> ScoreSummary:
        groups = self.by_example.values()
        count = sum(map(len, groups))
        return ScoreSummary(
            valid=count,
            errors=self.errors,
            scored_examples=len(groups),
            run_mean=fmean(chain.from_iterable(groups)) if count else None,
            sample_mean=fmean(map(fmean, groups)) if count else None,
        )


@dataclass(slots=True)
class _Run:
    example: int
    succeeded: bool
    failed: bool
    embedded: float | None
    primary: float | None = None
    correctness: float | None = None


class ExperimentStats:
    """Accumulate one experiment without materializing its sample × repetition grid."""

    def __init__(self, experiment: Experiment, examples: set[int]) -> None:
        self.examples = examples
        self.repetitions = experiment.repetitions
        metadata = experiment.metadata_
        metric = metadata.get("primary_metric")
        version = metadata.get("grading_version")
        snapshot = sha256(str(sorted(examples)).encode()).hexdigest()
        self.result = ResultSummary(
            metric=metric if isinstance(metric, str) and metric else None,
            grading_version=str(version) if version is not None else None,
            example_count=len(examples),
            planned=len(examples) * self.repetitions,
            snapshot=snapshot,
        )
        self.seen: set[tuple[int, int]] = set()
        self.runs: dict[int, _Run] = {}
        self.versions: set[str] = set()
        self.metrics: dict[str, _Scores] = defaultdict(_Scores)
        self.reports = _Scores()
        self.revision = sha256(str((snapshot, self.repetitions, metric, version)).encode())

    def add_run(
        self,
        uid: int,
        example: int,
        rep: int,
        error: str | None,
        status: str | None,
        task_error: str | None,
        report: Any,
        end_time: datetime,
        trace_id: str | None,
    ) -> None:
        self.revision.update(
            str((uid, example, rep, end_time, trace_id, status, error, task_error)).encode()
        )
        result = self.result
        if example not in self.examples or not 1 <= rep <= self.repetitions:
            result.unexpected += 1
            return
        if (example, rep) in self.seen:
            result.duplicates += 1
            return
        self.seen.add((example, rep))
        failed = execution_failed(error, status, task_error)
        succeeded = status == "ok" and not failed
        result.failed += int(failed)
        result.succeeded += int(succeeded)
        embedded = None
        if not failed and isinstance(report, dict):
            embedded = self.reports.add(
                example,
                report.get("score"),
                report.get("label"),
                report.get("error"),
                report.get("metadata") or {},
            )
            self.revision.update(str(report).encode())
        self.runs[uid] = _Run(example, succeeded, failed, embedded)

    def add_annotation(
        self,
        run_id: int,
        name: str,
        score: float | None,
        label: str | None,
        error: str | None,
        grader_error: str | None,
        invalid: str | None,
        version: str | None,
        end_time: datetime,
        annotation_id: int,
    ) -> None:
        self.revision.update(
            str(
                (
                    annotation_id,
                    run_id,
                    name,
                    end_time,
                    score,
                    label,
                    error,
                    grader_error,
                    invalid,
                    version,
                )
            ).encode()
        )
        run = self.runs.get(run_id)
        if run is None:
            return
        result = self.result
        if name == result.metric:
            result.persisted += 1
            if version is not None:
                self.versions.add(str(version))
            if result.grading_version and str(version) != result.grading_version:
                result.version_mismatches += 1
                self.metrics[name].errors += 1
                return
        if run.failed:
            return
        meta = {"grader_error": grader_error}
        if invalid is not None:
            meta["invalid_score"] = invalid
        value = self.metrics[name].add(run.example, score, label, error, meta)
        if name == result.metric:
            run.primary = value
            result.succeeded_valid += int(run.succeeded and value is not None)
        elif name == "correctness":
            run.correctness = value

    def finish(self) -> ResultSummary:
        result = self.result
        result.recorded = len(self.runs)
        result.missing = result.planned - result.recorded
        result.unknown = result.recorded - result.succeeded - result.failed
        result.embedded = self.reports.summary()
        result.calculated = result.embedded.valid
        result.metrics = {name: scores.summary() for name, scores in self.metrics.items()}
        if result.metric is not None and result.metric in result.metrics:
            result.primary = result.metrics[result.metric]
        result.valid = result.primary.valid
        result.recorded_versions = sorted(self.versions)
        result.conflicts = sum(
            len({run.embedded, run.primary, run.correctness} - {None}) > 1
            for run in self.runs.values()
        )
        result.revision = self.revision.hexdigest()
        return result


async def experiment_stats(
    session: AsyncSession, experiments: Sequence[Experiment]
) -> dict[int, ExperimentStats]:
    """Batch the snapshot, run and annotation projections for an entire REST page."""
    ids = [exp.id for exp in experiments]
    snapshot = ExperimentDatasetExample
    examples: dict[int, set[int]] = defaultdict(set)
    for eid, example in await session.execute(
        select(snapshot.experiment_id, snapshot.dataset_example_id).where(
            snapshot.experiment_id.in_(ids)
        )
    ):
        examples[eid].add(example)
    stats = {exp.id: ExperimentStats(exp, examples[exp.id]) for exp in experiments}
    run, annotation = ExperimentRun, ExperimentRunAnnotation
    runs = (
        select(
            run.experiment_id,
            run.id,
            run.dataset_example_id,
            run.repetition_number,
            run.error,
            run.output[("task_output", "status")].as_string(),
            run.output[("task_output", "error")].as_string(),
            run.output[("task_output", "grade_report")],
            run.end_time,
            run.trace_id,
        )
        .where(run.experiment_id.in_(ids))
        .order_by(run.id)
        .execution_options(yield_per=500)
    )
    async for row in await session.stream(runs):
        stats[row[0]].add_run(*row[1:])
    annotations = (
        select(
            run.experiment_id,
            run.id,
            annotation.name,
            annotation.score,
            annotation.label,
            annotation.error,
            annotation.metadata_["grader_error"].as_string(),
            annotation.metadata_["invalid_score"].as_string(),
            annotation.metadata_["version"].as_string(),
            annotation.end_time,
            annotation.id,
        )
        .join(annotation, annotation.experiment_run_id == run.id)
        .where(run.experiment_id.in_(ids))
        .order_by(annotation.id)
        .execution_options(yield_per=500)
    )
    async for row in await session.stream(annotations):
        stats[row[0]].add_annotation(*row[1:])
    for item in stats.values():
        item.finish()
    return stats


async def experiment_outcome(db: DbSessionFactory, experiment_id: int) -> dict[str, Any] | None:
    async with db() as session:
        experiment = await session.get(Experiment, experiment_id)
        if experiment is None:
            return None
        version_id = experiment.dataset_version_id
        result = (await experiment_stats(session, [experiment]))[experiment_id].result
    summary = job_summary(result)
    outcome = classify(summary)
    return {
        "experiment_id": str(GlobalID("Experiment", str(experiment_id))),
        "dataset_version_id": str(GlobalID("DatasetVersion", str(version_id))),
        "outcome": outcome,
        "summary": summary,
        "error": None if outcome == "complete" else MESSAGES[outcome],
    }


def job_summary(result: ResultSummary) -> dict[str, Any]:
    # Preserve the job completion contract. Detailed live statistics belong to REST.
    return {
        key: getattr(result, key)
        for key in (
            "metric",
            "planned",
            "recorded",
            "missing",
            "duplicates",
            "unexpected",
            "succeeded",
            "failed",
            "unknown",
            "calculated",
            "persisted",
            "valid",
        )
    }
