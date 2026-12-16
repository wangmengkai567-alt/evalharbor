"""Use the CLI's evaluator implementations on explicit, saved run/metric pairs."""

from __future__ import annotations

import argparse
import os
from typing import Any

from core.deal_server import _completed_metric_names_by_run
from core.eval_common import (
    STRICT_JUDGE,
    _as_dict,
    _enrich_output,
    _sum_cost,
    _task_output,
    evaluation_state,
)
from core.metric_builders import (
    JEV_DIMENSION_METRICS,
    _build_evaluators,
    _create_llm,
    _metrics_require_llm,
    _metrics_require_spans,
    _with_jev_dimension,
)
from core.metric_groups import (
    ALL_METRICS,
    LEGACY_METRIC_ALIASES,
    METRIC_GROUPS,
    metrics_for_parts,
)
from core.native_metrics import merge_upstream_eval_annotations
from core.span_store import span_dict_from_sqlite_row

COMPANIONS = [name + "_jev" for name in JEV_DIMENSION_METRICS]
VALID = {"numeric", "categorical"}


def catalog() -> dict[str, Any]:
    return {
        "groups": METRIC_GROUPS,
        "companions": COMPANIONS,
        "jev_configured": bool(
            os.getenv("OPENROUTER_API_KEY", "").strip() or os.getenv("A2E_JEV_API_KEY", "").strip()
        ),
    }


def expand(groups: list[str], metrics: list[str]) -> list[str]:
    if set(groups) - {*METRIC_GROUPS, "memory", "all"} or set(metrics) - {
        *ALL_METRICS, *COMPANIONS,
    }:
        raise ValueError("未知指标或分组。")
    names = list(metrics_for_parts(groups)) if groups else []
    names = list(dict.fromkeys([*names, *metrics]))
    if not names:
        raise ValueError("请至少选择一项扩展指标。")
    return _with_jev_dimension(names)


def specs(names: list[str], benchmark: str) -> list[dict[str, Any]]:
    return [
        {
            "name": name, "spans": _metrics_require_spans([name]),
            "kind": "jev" if name in COMPANIONS else
            "judge" if _metrics_require_llm([name], benchmark=benchmark) else "code",
        }
        for name in names
    ]


def evidence(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [span_dict_from_sqlite_row(row) for row in rows]


def completed(experiment: dict[str, Any]) -> dict[str, set[str]]:
    merge_upstream_eval_annotations(experiment)
    done = _completed_metric_names_by_run(experiment)
    for names in done.values():
        for metric, aliases in LEGACY_METRIC_ALIASES.items():
            if names.intersection(aliases):
                names.add(metric)
    return done


def unavailable(name: str, run: dict[str, Any], spans: list[dict[str, Any]]) -> str:
    if not run["output"] and run["error"]:
        return "运行失败且没有输出"
    if _metrics_require_spans([name]) and not spans:
        return "缺少执行轨迹" if run["trace_id"] else "缺少 Trace ID"
    if name == "tool_call_count":
        output = _enrich_output(run["output"], spans)
        if not (output.get("tool_calls") or output.get("tool_calls_full")
                or output["tool_observation"].get("complete") is True):
            return "缺少完整的工具观测，不能判为零次"
    if name == "cost" and not _sum_cost(spans)[0] and not any(
        _task_output(run["output"]).get(key) for key in ("cost", "total_cost", "cost_usd")
    ):
        return "没有记录模型调用成本"
    if name == "tool_recall":
        ref = _as_dict(run["example"]["output"])
        if not (ref.get("expected_actions") or ref.get("required_tools")):
            return "参考答案缺少应调用的工具"
    if name.removesuffix("_jev") in {
        "tool_invocation", "repeated_tool_call_rate", "self_correction_rate",
        "tool_execution_error_rate", "tool_selection",
    }:
        enriched = _enrich_output(run["output"], spans)
        if not (enriched.get("tool_calls") or enriched.get("tool_calls_full")):
            return "未观察到工具调用"
    return ""


def make_judge(profile: Any) -> Any:
    return _create_llm(argparse.Namespace(
        llm_provider="openai", llm_model=profile.profile.model, llm_base_url=profile.profile.base_url,
        llm_api_key=profile.key, llm_timeout=120,
    ))


def evaluate(
    name: str, run: dict[str, Any], spans: list[dict[str, Any]], benchmark: str, llm: Any,
) -> tuple[str, dict[str, Any]]:
    # Keep evaluator-local state and native evidence isolated across repetitions.
    evaluator = _build_evaluators(
        [name], llm=llm, spans_by_run_id={run["id"]: spans}, benchmark=benchmark,
    )[name]
    example = run["example"]
    token = STRICT_JUDGE.set(True)
    try:
        result = evaluator.evaluate(
            output=run["output"], expected=example["output"], reference=example["output"],
            input=example["input"], metadata=example["metadata"], example=example,
            experiment_run_id=run["id"],
        )
    finally:
        STRICT_JUDGE.reset(token)
    state = evaluation_state(result)
    if state == "unscored":
        explanation = str(result.get("explanation") or "").lower()
        if any(word in explanation for word in (
            "failed", "exception", "invalid label", "did not return", "timeout", "api key",
        )):
            state = "error"
    return state, result
