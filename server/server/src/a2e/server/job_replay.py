"""Build replay scopes from the source experiment's versioned example snapshot."""

from dataclasses import replace
from typing import Any, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from strawberry.relay import GlobalID

from a2e.db.models import (
    BenchmarkRunJob,
    DatasetExampleRevision,
    DatasetVersion,
    Experiment,
    ExperimentDatasetExample,
)
from a2e.server.benchmark_commands import (
    MODEL_BUDGETS,
    ExperimentCommand,
    ExperimentRunRequest,
    GeneratedRunRequest,
    PositiveCount,
    RunRequest,
    Seconds,
)
from a2e.server.benchmark_outcomes import experiment_stats
from a2e.server.experiments.utils import experiment_key
from a2e.server.types import DbSessionFactory


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    project_name: str | None = None
    concurrency: PositiveCount | None = None
    timeout: PositiveCount | None = None
    max_turns: PositiveCount | None = None
    max_tokens: PositiveCount | None = None
    llm_timeout: Seconds | None = None
    run_deadline: Seconds | None = None


class RetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    mode: Literal["failed", "rerun", "grade", "extension"]
    changes: Changes = Field(default_factory=Changes)
    preview_id: str | None = None
    idempotency_key: str | None = Field(None, pattern="^[a-f0-9]{32}$")


def original(job: BenchmarkRunJob, body: RetryRequest) -> ExperimentRunRequest:
    saved = job.snapshot
    if not saved:
        raise HTTPException(422, "原任务没有配置快照，无法重放。")
    args: dict[str, Any] = dict(dataset=job.dataset, agent=job.agent, n=job.n)
    if saved.get("extensions"):
        args["extensions"] = saved["extensions"]["selection"]
    changes = body.changes.model_dump(exclude_none=True)
    try:
        if job.dataset_version_id:
            if changes:
                raise HTTPException(422, "自建测试集的运行预算由适配器固定。")
            if profile := saved.get("judge_profile"):
                args["judge_profile"] = {"id": profile["id"], "version": profile["version"]}
            return GeneratedRunRequest(**args, version_id=job.dataset_version_id)
        profile = saved.get("model_profile")
        if not isinstance(profile, dict) or profile.get("purpose") != "benchmark":
            raise HTTPException(422, "原任务未绑定个人被测模型，请新建实验并选择模型。")
        args["model_profile"] = {"id": profile["id"], "version": profile["version"]}
        for key in (
            "project_name",
            "sample_seed",
            "domain",
            "task_ids",
            "exclude_categories",
            "concurrency",
            "timeout",
            *MODEL_BUDGETS,
        ):
            if key in saved:
                args[key] = saved[key]
        if body.mode == "failed" or saved.get("sampling_strategy") == "replay":
            args.pop("sample_seed", None)
        return RunRequest.model_validate({**args, **changes})
    except (KeyError, ValidationError) as exc:
        raise HTTPException(422, "原始运行配置不完整或修改参数无效。") from exc


async def scope_for(
    db: DbSessionFactory,
    job: BenchmarkRunJob,
    failed_only: bool,
) -> dict[str, Any]:
    if not job.experiment_id:
        raise HTTPException(422, "原任务没有实验记录，无法确定样本范围。")
    eid = experiment_key(job.experiment_id)
    async with db() as session:
        exp = await session.get(Experiment, eid)
        if not exp or exp.repetitions != 1:
            raise HTTPException(422, "缺少原实验或不支持精确重放多次重复的样本。")
        version = await session.get(DatasetVersion, exp.dataset_version_id)
        vid = str(GlobalID("DatasetVersion", str(exp.dataset_version_id)))
        saved = job.snapshot or {}
        if (
            not version
            or version.dataset_id != exp.dataset_id
            or (job.dataset_version_id and job.dataset_version_id != vid)
            or (saved.get("actual_version_id") and saved["actual_version_id"] != vid)
        ):
            raise HTTPException(422, "无法核实原测试集版本。")
        stats = (await experiment_stats(session, [exp]))[eid]
        if stats.result.duplicates or stats.result.unexpected:
            raise HTTPException(422, "存在重复或计划外运行，无法安全确定重试范围。")
        rows = await session.scalars(
            select(DatasetExampleRevision)
            .join(
                ExperimentDatasetExample,
                ExperimentDatasetExample.dataset_example_revision_id == DatasetExampleRevision.id,
            )
            .where(ExperimentDatasetExample.experiment_id == eid)
        )
        task_ids = exp.metadata_.get("sample_task_ids")
        by_task = {}
        for row in rows:
            task_id = row.metadata_.get("task_id")
            if not isinstance(task_id, str) or not task_id.strip() or task_id in by_task:
                raise HTTPException(422, "快照缺少唯一的任务 ID，无法重放。")
            by_task[task_id] = row.dataset_example_id
        if (
            not task_ids
            or not isinstance(task_ids, list)
            or not all(isinstance(t, str) and t.strip() for t in task_ids)
            or len(task_ids) != len(by_task)
            or set(task_ids) != by_task.keys()
            or set(by_task.values()) != stats.examples
            or saved.get("selected_n") != len(task_ids)
        ):
            raise HTTPException(422, "原样本 ID 缺失、重复或与计划不符，禁止扩大执行范围。")
        failed = {run.example for run in stats.runs.values() if run.failed}
        missing = stats.examples - {run.example for run in stats.runs.values()}
        tasks = [t for t in task_ids if not failed_only or by_task[t] in failed | missing]
        if not tasks:
            raise HTTPException(422, "没有确认执行失败或缺失的样本。评分失败请使用只补主评分。")
        ids = [by_task[t] for t in tasks]
        return dict(
            tasks=tasks,
            ids=ids,
            examples=[str(GlobalID("DatasetExample", str(i))) for i in ids],
            version_id=vid,
            dataset_id=str(GlobalID("Dataset", str(exp.dataset_id))),
            revision=stats.result.revision,
        )


def bind_replay(
    job: BenchmarkRunJob,
    command: ExperimentCommand,
    scope: dict[str, Any] | None,
    body: RetryRequest,
) -> ExperimentCommand:
    saved = job.snapshot or {}
    config = command.snapshot
    if command.adapter is not None and config["agent_adapter_version"] != saved.get(
        "agent_adapter_version"
    ):
        raise HTTPException(422, "原适配器配置已变更，请按当前配置新建实验。")
    changes = {
        key: [saved.get(key), config[key]]
        for key in body.changes.model_dump(exclude_none=True)
        if saved.get(key) != config[key]
    }
    config.update(
        parent_id=job.id, source_experiment=job.experiment_id, operation=body.mode, changes=changes
    )
    if not scope:
        return command
    if any(config.get(k) != saved.get(k) for k in ("primary_metric", "grading_version")):
        raise HTTPException(422, "评分器版本已变化，无法按原条件重放。")
    size = len(scope["tasks"])
    config.update(
        sampling_strategy="replay",
        sample_seed=None,
        seed_source=None,
        selected_n=size,
        source_version=scope["version_id"],
        sample_task_ids=scope["tasks"],
    )
    if config.get("extensions"):
        config["extensions"]["run_limit"] = size
    return replace(command, replay=scope)
