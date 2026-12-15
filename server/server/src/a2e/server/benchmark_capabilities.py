"""Compute the Web catalog and enforce the same eligibility at submission."""

import asyncio
import os
import subprocess
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select

from a2e.db.models import WebModelProfile
from a2e.server.benchmark_commands import MODEL_BUDGETS, RunRequest, invalid
from a2e.server.benchmark_process import RunnerError, read_registry
from a2e.server.model_profiles import profile_view
from a2e.server.types import DbSessionFactory

# Canonical IDs, independent of installation. Missing registrations remain visible.
CATALOG = (
    "humaneval", "swe-bench-lite", "swe-bench-verified", "swe-bench-pro",
    "agieval", "arc-challenge", "bbh", "commonsenseqa", "gsm8k", "hellaswag",
    "math", "mmlu", "mmlu-pro", "openbookqa", "truthfulqa", "gpqa", "deepsearchqa",
    "gdpval-aa", "traject-bench", "tau-bench", "tau2", "tau3", "terminal-bench-2.1",
)

# A registry entry alone is not evidence of a completed Web experiment.
VERIFIED = {
    "mmlu": ("agno", "langgraph", "openai-agents"),
    "mmlu-pro": ("agno", "langgraph"),
    "traject-bench": ("agno",),
}

GUIDANCE = {
    "unregistered": "请管理员在 task 注册表中核对基准、框架及主评分器。",
    "sandbox_required": "需要隔离环境，请管理员准备沙盒并完成验证后再开放。",
    "incompatible": "框架的协议、绑定或隔离环境与当前网页执行方式不兼容，请更换框架。",
    "dependency_missing": "请管理员检查 task 环境的依赖。独立环境的框架暂不支持网页运行。",
    "data_missing": "请管理员在 task 环境中准备对应数据分片，并检查服务的缓存目录。",
    "unverified": "此组合尚未完成网页运行和主评分验证，暂未开放。",
    "model_missing": "请在「系统设置 → 模型配置」启用已配置凭据的被测模型。",
}


def load_registry(submission: RunRequest | None = None) -> dict[str, Any]:
    try:
        selection = submission.model_dump(
            include={"dataset", *MODEL_BUDGETS}, exclude_none=True,
        ) if submission else None
        registry = read_registry(selection)
        for key in ("dataset_meta", "agent_meta", "graders"):
            if not isinstance(registry[key], dict):
                raise ValueError
        for key in ("datasets", "agents"):
            if not isinstance(registry[key], list) or not registry[key]:
                raise ValueError
        return registry
    except RunnerError as exc:
        raise HTTPException(503, str(exc)) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(503, "读取评测注册表超时。") from exc
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(503, "无法读取 task 环境中的评测注册表。") from exc


def _benchmark(
    key: str, registry: dict[str, Any], agents: list[str], model_ready: bool,
) -> dict[str, Any]:
    meta = registry["dataset_meta"].get(key, {})
    grader = registry["graders"].get(key)
    common = []
    if (
        key not in registry["datasets"] or not meta
        or (not grader and not meta.get("missing"))
    ):
        common.append("unregistered")
    if meta.get("sandbox") or meta.get("kind") == "sandbox":
        common.append("sandbox_required")
    if meta.get("missing"):
        common.append("dependency_missing")
    if meta.get("samples") == 0 or (
        key in VERIFIED and meta.get("samples") is None and not meta.get("missing")
    ):
        common.append("data_missing")

    combinations = {}
    for agent in agents:
        info = registry["agent_meta"].get(agent)
        reasons = common.copy()
        if not info or agent not in registry["agents"]:
            reasons.append("unregistered")
        else:
            protocols = info["requirements"]["protocols"]
            if (
                info["isolated"] or "openai_chat_completions" not in protocols
                or (not info["supports_any_binding"] and key != "tau-bench")
            ):
                reasons.append("incompatible")
            if info["missing"]:
                reasons.append("dependency_missing")
        verified = agent in VERIFIED.get(key, ())
        if not verified:
            reasons.append("unverified")
        if not model_ready:
            reasons.append("model_missing")
        combinations[agent] = {
            "verified": verified, "runnable": not reasons,
            "reasons": list(dict.fromkeys(reasons)),
        }
    available = [agent for agent, item in combinations.items() if item["runnable"]]
    return {
        "domains": ["retail", "airline"] if key in {"tau-bench", "tau2", "tau3"} else [],
        "task_filters": key == "terminal-bench-2.1",
        "grader": grader, "kind": meta.get("kind"), "source": meta.get("source"),
        "samples": meta.get("samples"), "missing": meta.get("missing", []),
        "combinations": combinations, "available": available,
    }


async def capabilities(
    db: DbSessionFactory, *, submission: RunRequest | None = None,
) -> dict[str, Any]:
    registry = await asyncio.to_thread(load_registry, submission)
    async with db() as session:
        profiles = list(await session.scalars(
            select(WebModelProfile).where(WebModelProfile.purpose == "target")
        ))
        ready = any(p.enabled and profile_view(p, False)["configured"] for p in profiles)
    if submission and not profiles and not submission.model_profile:
        # Preserve existing API clients on deployments without managed target profiles.
        ready = bool(
            (submission.api_key or os.getenv("OPENAI_API_KEY", "").strip())
            and (submission.api_base or os.getenv("OPENAI_API_BASE", "").strip())
            and (submission.model or os.getenv("A2E_MODEL", "").strip())
        )
    try:
        verified_agents = [agent for group in VERIFIED.values() for agent in group]
        agents = list(dict.fromkeys([*verified_agents, *registry["agents"]]))
        benchmarks = {key: _benchmark(key, registry, agents, ready) for key in CATALOG}
    except (TypeError, AttributeError, KeyError) as exc:
        raise HTTPException(503, "评测注册表结构无效。") from exc
    if submission and submission.dataset in benchmarks:
        meta = registry["dataset_meta"].get(submission.dataset, {})
        benchmarks[submission.dataset].update(
            settings=meta.get("settings"), invalid_budget=meta.get("invalid_budget"),
        )
    return {
        "benchmarks": benchmarks, "agents": registry["agent_meta"], "guidance": GUIDANCE,
        "model_ready": ready,
        "options": {k: row["available"] for k, row in benchmarks.items() if row["available"]},
    }


async def validate_combination(db: DbSessionFactory, request: RunRequest) -> dict[str, Any]:
    catalog = await capabilities(db, submission=request)
    row = catalog["benchmarks"].get(request.dataset)
    pair = row and row["combinations"].get(request.agent)
    if not pair:
        raise HTTPException(422, "基准或框架未注册到网页目录。")
    if request.domain is not None and request.domain not in row["domains"]:
        raise invalid("domain", "当前基准不支持该领域。")
    if request.task_ids or request.exclude_categories:
        if not row["task_filters"]:
            field = "task_ids" if request.task_ids else "exclude_categories"
            raise invalid(field, "仅 Terminal-Bench 2.1 支持指定任务或排除类别。")
        if request.task_ids and request.exclude_categories:
            raise invalid("exclude_categories", "指定任务时不能再排除类别。")
        if request.task_ids and request.n != "all" and request.n > len(request.task_ids):
            raise invalid("n", "样本数超过指定任务数量。")
    if request.n == "all" and request.sample_seed is not None:
        raise invalid("sample_seed", "全量运行不使用随机种子。")
    if not pair["runnable"]:
        raise HTTPException(422, "".join(GUIDANCE[code] for code in pair["reasons"]))
    if request.n != "all" and request.n > row["samples"]:
        raise invalid("n", f"所选基准最多可运行 {row['samples']} 条样本。")
    if row["invalid_budget"] in MODEL_BUDGETS:
        raise invalid(row["invalid_budget"], "环境预算无效，请指定正数或联系管理员。")
    if not row["settings"]:
        raise HTTPException(503, "无法读取执行器预算。")
    return row
