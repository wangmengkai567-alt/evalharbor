"""Compute the Web catalog and enforce the same eligibility at submission."""

import asyncio
import subprocess
from typing import Any

from fastapi import HTTPException

from a2e.server.benchmark_commands import RunRequest, invalid
from a2e.server.benchmark_process import RunnerError, read_registry

# Canonical IDs, independent of installation. Missing registrations remain visible.
CATALOG = (
    "humaneval", "swe-bench-lite", "swe-bench-verified", "swe-bench-pro",
    "agieval", "arc-challenge", "bbh", "commonsenseqa", "gsm8k", "hellaswag",
    "math", "mmlu", "mmlu-pro", "openbookqa", "truthfulqa", "gpqa", "deepsearchqa",
    "gdpval-aa", "traject-bench", "tau-bench", "tau2", "tau3", "terminal-bench-2.1",
)

# These datasets have deterministic graders for the external agent contract.
VERIFIED = {"mmlu", "mmlu-pro", "traject-bench"}

GUIDANCE = {
    "unregistered": "请管理员核对基准及主评分器。",
    "sandbox_required": "需要隔离环境，请管理员准备沙盒并完成验证后再开放。",
    "dependency_missing": "请管理员检查 task 环境的依赖。",
    "data_missing": "请管理员准备对应数据分片，并检查服务的缓存目录。",
    "unverified": "该基准尚未验证外部智能体的执行和评分，暂未开放。",
    "agent_missing": "请在「系统设置 → 智能体适配器」添加并启用智能体。",
}


def load_registry() -> dict[str, Any]:
    try:
        registry = read_registry()
        for key in ("dataset_meta", "graders", "settings"):
            if not isinstance(registry[key], dict):
                raise ValueError
        if not isinstance(registry["datasets"], list) or not registry["datasets"]:
            raise ValueError
        return registry
    except RunnerError as exc:
        raise HTTPException(503, str(exc)) from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(503, "读取评测注册表超时。") from exc
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(503, "无法读取 task 环境中的评测注册表。") from exc


def _benchmark(
    key: str, registry: dict[str, Any], agents: list[str],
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

    if key not in VERIFIED:
        common.append("unverified")
    if not agents:
        common.append("agent_missing")
    return {
        "grader": grader, "kind": meta.get("kind"), "source": meta.get("source"),
        "samples": meta.get("samples"), "missing": meta.get("missing", []),
        "reasons": common, "available": [] if common else agents,
    }


async def capabilities(adapters: list[dict[str, Any]]) -> dict[str, Any]:
    registry = await asyncio.to_thread(load_registry)
    agents = {item["id"]: item["label"] for item in adapters}
    benchmarks = {key: _benchmark(key, registry, list(agents)) for key in CATALOG}
    return {
        "benchmarks": benchmarks, "agents": agents, "guidance": GUIDANCE,
        "options": {k: row["available"] for k, row in benchmarks.items() if row["available"]},
    }


async def validate_combination(request: RunRequest) -> dict[str, Any]:
    if request.dataset not in CATALOG:
        raise HTTPException(422, "基准未注册到网页目录。")
    registry = await asyncio.to_thread(load_registry)
    row = _benchmark(request.dataset, registry, [request.agent])
    if row["reasons"]:
        raise HTTPException(422, "".join(GUIDANCE[code] for code in row["reasons"]))
    if request.n == "all" and request.sample_seed is not None:
        raise invalid("sample_seed", "全量运行不使用随机种子。")
    if request.n != "all" and request.n > row["samples"]:
        raise invalid("n", f"所选基准最多可运行 {row['samples']} 条样本。")
    return {**row, "settings": registry["settings"]}
