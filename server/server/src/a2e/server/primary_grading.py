"""Primary-score repair only for successfully executed, ungraded saved runs."""

import asyncio
import json
import os
import subprocess
from typing import Any

from fastapi import HTTPException

from a2e.db.models import BenchmarkRunJob
from a2e.server.benchmark_capabilities import VERIFIED
from a2e.server.benchmark_outcomes import _valid
from a2e.server.benchmark_process import _stop_process, _task_command, _task_env
from a2e.server.extension_plans import EvaluationRequest, Plan, _load
from a2e.server.model_profiles import Decrypt, ProfileChoice, resolve_profile, snapshot
from a2e.server.types import DbSessionFactory


def _saved_report(run: dict[str, Any], version: str) -> dict[str, Any] | None:
    report = run["output"].get("grade_report")
    if not isinstance(report, dict):
        return None
    meta = report.get("metadata") or {}
    if meta.get("version") == version and _valid(
        report.get("score"), report.get("label"), report.get("error"), meta,
    ):
        return report
    return None


async def primary_plan(
    db: DbSessionFactory, job: BenchmarkRunJob, eid: int, *, decrypt: Decrypt | None,
) -> Plan:
    data = await _load(db, eid, EvaluationRequest())
    stats, runs = data["stats"], data["runs"]
    config = job.snapshot or {}
    generated = bool(job.dataset_version_id)
    if (
        not stats.metric
        or not stats.grading_version
        or stats.metric != config.get("primary_metric")
        or stats.grading_version != config.get("grading_version")
        or stats.duplicates
        or stats.unexpected
        or (not generated and job.dataset not in VERIFIED)
    ):
        raise HTTPException(422, "无法核实原主评分器版本或运行范围，禁止补主评分。")
    targets = [(uid, stats.metric) for uid, run in runs.items() if run["needs_primary"]]
    if not targets:
        raise HTTPException(422, "没有执行成功且缺少有效主评分的运行。")
    judge = None
    generator = None
    if generated and any(
        runs[uid]["example"]["output"].get("answer_mode") == "rubric"
        and _saved_report(runs[uid], stats.grading_version) is None
        for uid, _ in targets
    ):
        saved = config.get("judge_profile")
        if not saved:
            raise HTTPException(422, "原任务未保存可核验的裁判配置。")
        from a2e.db.models import Experiment

        async with db() as session:
            experiment = await session.get_one(Experiment, eid)
            generator = experiment.metadata_.get("generator_model")
        if not generator:
            raise HTTPException(422, "无法确认原测试集生成模型。")
        judge = await resolve_profile(
            db,
            ProfileChoice(id=saved["id"], version=saved["version"]),
            "judge",
            decrypt=decrypt,
        )
    preview = dict(
        planned=len(targets),
        skipped=0,
        primary=stats.metric,
        version=stats.grading_version,
        revision=stats.revision,
        generated=generated,
        agent=config.get("agent"),
        generator=generator,
        needs_judge=bool(judge),
        judge=snapshot(judge.profile) if judge else None,
        metrics=[dict(name=stats.metric, kind="judge" if judge else "code")],
        runs=[uid for uid, _ in targets],
    )
    return Plan(preview, judge, job.dataset, runs, {}, targets, primary=True)


async def grade(plan: Plan, run: dict[str, Any]) -> dict[str, Any]:
    # A lost annotation write does not justify calling a rubric judge twice.
    if plan.preview["generated"]:
        report = _saved_report(run, plan.preview["version"])
        if report is not None:
            return report
    command, root = _task_command("grade_saved_run.py", ())
    env = _task_env()
    if plan.judge:
        env.update(plan.judge.judge_environment())
    data = dict(
        output=run["output"],
        example=run["example"],
        dataset=plan.benchmark,
        agent=plan.preview["agent"],
        metric=plan.preview["primary"],
        version=plan.preview["version"],
        generated=plan.preview["generated"],
        generator=plan.preview.get("generator"),
    )
    process = await asyncio.create_subprocess_exec(
        *command,
        cwd=root,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=os.name == "posix",
    )
    try:
        stdout, _ = await asyncio.wait_for(process.communicate(json.dumps(data).encode()), 120)
    finally:
        await _stop_process(process)
    if process.returncode:
        raise ValueError("评分器未能处理已保存的运行")
    result = json.loads(stdout.splitlines()[-1])
    if not _valid(
        result.get("score"), result.get("label"), result.get("error"), result["metadata"]
    ):
        raise ValueError("主评分结果无效")
    return result
