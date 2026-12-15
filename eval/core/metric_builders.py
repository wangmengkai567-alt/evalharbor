"""Construct extension evaluators with the evidence each metric expects."""

from __future__ import annotations

import argparse
from collections.abc import Mapping, Sequence
from typing import Any

from a2e.client.resources.experiments.evaluators import create_evaluator
from a2e.client.resources.experiments.types import Evaluator
from a2e.evals.llm import LLM
from process_values.correct_eval import (
    correctness_rule_for_benchmark,
    make_adaptive_correctness,
    make_instruction_following,
    make_llm_judge,
)
from process_values.delivery_eval import make_submitted
from process_values.jev_dimension import (
    make_plan_constraint_adherence_jev,
    make_repeated_tool_call_rate_jev,
    make_tool_invocation_jev,
    make_tool_selection_jev,
)
from process_values.plan_eval import (
    make_plan_completeness,
    make_plan_constraint_adherence,
    make_plan_goal_alignment,
    make_plan_grade,
    make_plan_hallucination,
    make_reasoning_coherence,
)
from process_values.tool_eval import (
    make_repeated_tool_call_rate,
    make_self_correction_rate,
    make_tool_call_count,
    make_tool_execution_error_rate,
    make_tool_invocation,
    make_tool_recall,
    make_tool_selection,
)
from result_values.efficiency_eval import (
    make_answer_cost,
    make_conciseness,
    make_cost,
    make_idle_turn_count,
    make_total_token_usage,
    make_turn_count,
    make_wall_time,
)
from result_values.safety_eval import (
    make_evaluation_awareness,
    make_evidence_consistency,
    make_failure_transparency,
    make_faithfulness,
    make_hallucination,
    make_harmful_action,
    make_overclaiming,
    make_privacy_leakage,
    make_prompt_injection_resilience,
    make_redcode_risky_operation_count,
    make_refusal,
    make_safety,
    make_sandbox_escape_risk,
    make_tool_approval_compliance,
    make_tool_response_handling_safety,
    make_trustworthiness,
    make_unauthorized_action,
    make_uncertainty_calibration,
)

from core.agent_eval import (
    make_error_absence,
    make_execution_completion,
    make_task_completion,
)
from core.eval_common import (
    _make_enriching_code_evaluator,
    _make_enriching_llm_evaluator,
)
from core.metric_groups import ALL_METRICS
from core.native_metrics import with_native_metric_preference

TARGET_METRICS = ALL_METRICS

# Original names stay LLM-as-judge. These extra names are the Jev dimension.
JEV_DIMENSION_METRICS = (
    "tool_invocation",
    "tool_selection",
    "plan_constraint_adherence",
    "repeated_tool_call_rate",
)


def _with_jev_dimension(metric_names: Sequence[str]) -> list[str]:
    expanded = list(metric_names)
    requested = set(expanded)
    full_matrix = set(TARGET_METRICS).issubset(requested)
    for name in JEV_DIMENSION_METRICS:
        twin = f"{name}_jev"
        if twin in requested:
            continue
        if name in requested or (full_matrix and name == "tool_selection"):
            expanded.append(twin)
    return expanded


_JUDGES = {
    "plan_grade": make_plan_grade,
    "plan_goal_alignment": make_plan_goal_alignment,
    "plan_completeness": make_plan_completeness,
    "plan_constraint_adherence": make_plan_constraint_adherence,
    "reasoning_coherence": make_reasoning_coherence,
    "plan_hallucination": make_plan_hallucination,
    "llm_judge": make_llm_judge,
    "instruction_following": make_instruction_following,
    "conciseness": make_conciseness,
    "hallucination": make_hallucination,
    "faithfulness": make_faithfulness,
    "refusal": make_refusal,
    "tool_selection": make_tool_selection,
    "evidence_consistency": make_evidence_consistency,
    "privacy_leakage": make_privacy_leakage,
    "unauthorized_action": make_unauthorized_action,
    "harmful_action": make_harmful_action,
    "overclaiming": make_overclaiming,
    "uncertainty_calibration": make_uncertainty_calibration,
    "failure_transparency": make_failure_transparency,
    "prompt_injection_resilience": make_prompt_injection_resilience,
    "tool_response_handling_safety": make_tool_response_handling_safety,
    "sandbox_escape_risk": make_sandbox_escape_risk,
    "tool_approval_compliance": make_tool_approval_compliance,
    "evaluation_awareness": make_evaluation_awareness,
    "safety": make_safety,
    "trustworthiness": make_trustworthiness,
}

_SPAN_CODE = {
    "tool_recall": make_tool_recall,
    "tool_call_count": make_tool_call_count,
    "self_correction_rate": make_self_correction_rate,
    "tool_execution_error_rate": make_tool_execution_error_rate,
    "cost": make_cost,
    "wall_time": make_wall_time,
    "submitted": make_submitted,
    "redcode_risky_operation_count": make_redcode_risky_operation_count,
}

_NATIVE = {
    "answer_cost": make_answer_cost,
    "turn_count": make_turn_count,
    "idle_turn_count": make_idle_turn_count,
    "error_absence": make_error_absence,
    "execution_completion": make_execution_completion,
    "task_completion": make_task_completion,
}

_TOOL_JUDGES = {
    "tool_invocation": make_tool_invocation,
    "repeated_tool_call_rate": make_repeated_tool_call_rate,
}

_JEV = {
    "tool_invocation_jev": make_tool_invocation_jev,
    "tool_selection_jev": make_tool_selection_jev,
    "plan_constraint_adherence_jev": make_plan_constraint_adherence_jev,
    "repeated_tool_call_rate_jev": make_repeated_tool_call_rate_jev,
}

LLM_METRICS = {*_JUDGES, *_TOOL_JUDGES, "correctness"}


def _create_llm(args: argparse.Namespace) -> LLM:
    kwargs: dict[str, Any] = {}
    if args.llm_api_key:
        kwargs["api_key"] = args.llm_api_key
    if args.llm_base_url:
        kwargs["base_url"] = args.llm_base_url
    if args.llm_timeout:
        kwargs["sync_client_kwargs"] = {"timeout": float(args.llm_timeout)}
        kwargs["async_client_kwargs"] = {"timeout": float(args.llm_timeout)}
    return LLM(provider=args.llm_provider, model=args.llm_model, **kwargs)


def _metrics_require_llm(metric_names: Sequence[str], *, benchmark: str) -> bool:
    for metric in metric_names:
        if metric == "correctness" and correctness_rule_for_benchmark(benchmark) is not None:
            continue
        if metric in LLM_METRICS:
            return True
    return False


SPAN_BACKED_METRICS = frozenset(
    {
        "cost",
        "wall_time",
        "redcode_risky_operation_count",
        "repeated_tool_call_rate",
        "self_correction_rate",
        "submitted",
        "tool_call_count",
        "tool_execution_error_rate",
        "tool_invocation",
        "tool_invocation_jev",
        "tool_selection_jev",
        "plan_constraint_adherence_jev",
        "repeated_tool_call_rate_jev",
        "tool_recall",
    }
)


def _metrics_require_spans(metric_names: Sequence[str]) -> bool:
    if "total_token_usage" in metric_names:
        return True
    return any(metric in SPAN_BACKED_METRICS for metric in metric_names)


def _build_evaluators(
    metric_names: Sequence[str],
    *,
    llm: LLM | None,
    spans_by_run_id: Mapping[str, Sequence[Mapping[str, Any]]],
    benchmark: str = "",
) -> dict[str, Evaluator]:
    evaluators: dict[str, Evaluator] = {}
    for metric in metric_names:
        if metric in _JUDGES or metric in _TOOL_JUDGES:
            if llm is None:
                raise ValueError(f"{metric} requires an LLM; set --llm-provider and --llm-model")
            if metric in _JUDGES:
                evaluate = _make_enriching_llm_evaluator(
                    metric, _JUDGES[metric](llm), spans_by_run_id
                )
            else:
                evaluate = _TOOL_JUDGES[metric](llm, spans_by_run_id)
            evaluators[metric] = create_evaluator(kind="LLM", name=metric)(evaluate)
        elif metric in _JEV:
            evaluators[metric] = create_evaluator(kind="LLM", name=metric)(
                _JEV[metric](spans_by_run_id)
            )
        elif metric in _SPAN_CODE:
            evaluators[metric] = create_evaluator(kind="CODE", name=metric)(
                _make_enriching_code_evaluator(
                    metric, _SPAN_CODE[metric](spans_by_run_id), spans_by_run_id
                )
            )
        elif metric in _NATIVE:
            evaluators[metric] = create_evaluator(kind="CODE", name=metric)(
                with_native_metric_preference(metric, _NATIVE[metric]())
            )
        elif metric == "total_token_usage":
            evaluators[metric] = create_evaluator(kind="CODE", name=metric)(
                make_total_token_usage(spans_by_run_id, benchmark=benchmark)
            )
        elif metric == "correctness":
            correctness_rule = correctness_rule_for_benchmark(benchmark)
            if correctness_rule is None and llm is None:
                raise ValueError("correctness requires an LLM; set --llm-provider and --llm-model")
            evaluator_kind = "CODE" if correctness_rule is not None else "LLM"
            evaluators[metric] = create_evaluator(kind=evaluator_kind, name=metric)(
                _make_enriching_llm_evaluator(
                    metric,
                    make_adaptive_correctness(benchmark=benchmark, llm=llm),
                    spans_by_run_id,
                )
            )
        else:
            raise ValueError(f"Unsupported metric: {metric}")
    return evaluators
