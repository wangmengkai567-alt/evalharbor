"""Select missing extension grades and schedule synchronous or concurrent write-back."""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any

from a2e.client import AsyncClient, Client
from a2e.client.experiments import (
    async_evaluate_experiment,
    evaluate_experiment,
    get_experiment,
)
from a2e.client.resources.experiments.types import DRY_RUN

from core.eval_common import evaluation_state
from core.experiment_evidence import (
    _dataset_name_for_experiment,
    _detect_benchmark,
    _discover_experiment_id,
    _fetch_spans_by_run_id,
)
from core.experiment_evidence import (
    _parse_datetime as _parse_datetime,
)
from core.metric_builders import (
    JEV_DIMENSION_METRICS,
    TARGET_METRICS,
    _build_evaluators,
    _create_llm,
    _metrics_require_llm,
    _metrics_require_spans,
    _with_jev_dimension,
)
from core.metric_builders import (
    LLM_METRICS as LLM_METRICS,
)
from core.native_metrics import merge_upstream_eval_annotations

LOGGER = logging.getLogger("deal_server")


def _completed_metric_names_by_run(experiment: Mapping[str, Any]) -> dict[str, set[str]]:
    names: dict[str, set[str]] = defaultdict(set)
    for annotation in experiment.get("evaluation_runs", []):
        row = annotation if isinstance(annotation, Mapping) else vars(annotation)
        if str(row.get("id", "")).startswith(f"{DRY_RUN}_"):
            continue
        run_id = row.get("experiment_run_id")
        name = row.get("name")
        state = evaluation_state(row.get("result"), error=row.get("error"), metadata=row.get("metadata"))
        if run_id and name and state in {"numeric", "categorical"}:
            names[str(run_id)].add(str(name))
    return names


def _select_metrics(
    experiment: Mapping[str, Any],
    requested: Sequence[str],
    *,
    force: bool,
) -> list[str]:
    # The annotation key is (run_id, name). Even --force must preserve the primary grade.
    primary = experiment["experiment_metadata"].get("primary_metric")
    if primary in requested:
        LOGGER.warning("skip extension %s reserved for primary grading", primary)
        requested = [name for name in requested if name != primary]
    if force:
        return list(requested)
    task_run_ids = [str(run.get("id")) for run in experiment.get("task_runs", []) if run.get("id")]
    completed_by_run = _completed_metric_names_by_run(experiment)
    selected: list[str] = []
    for metric in requested:
        if task_run_ids and all(metric in completed_by_run.get(run_id, set()) for run_id in task_run_ids):
            LOGGER.info("skip metric %s because all runs already have it", metric)
            continue
        selected.append(metric)
    return selected


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Evaluate terminal-bench experiment runs and write annotations back to A2E."
    )
    parser.add_argument("--base-url", default=os.getenv("A2E_BASE_URL", "http://localhost:6006"))
    parser.add_argument("--experiment-id", default=None)
    parser.add_argument("--dataset-name", default="terminal-bench-2")
    parser.add_argument("--experiment-name", default=None)
    parser.add_argument("--project-name", default=None)
    parser.add_argument(
        "--benchmark",
        default=None,
        help="Override benchmark detection for old experiments without dataset metadata.",
    )
    parser.add_argument("--metrics", default=",".join(TARGET_METRICS))
    parser.add_argument("--force", action="store_true", help="Re-run metrics even when annotations exist.")
    parser.add_argument("--dry-run", action="store_true", help="Compute but do not write annotations.")
    parser.add_argument("--timeout", type=int, default=120)
    parser.add_argument(
        "--concurrency",
        type=int,
        default=int(os.getenv("AEP_EVAL_CONCURRENCY", "8")),
        help="Concurrent (run x metric) evaluations; >1 uses async client executor.",
    )
    parser.add_argument("--span-limit", type=int, default=1000)
    parser.add_argument("--llm-provider", default=os.getenv("A2E_EVAL_LLM_PROVIDER", "openai"))
    parser.add_argument("--llm-model", default=os.getenv("A2E_EVAL_LLM_MODEL", os.getenv("A2E_MODEL", "qwen-max")))
    parser.add_argument("--llm-base-url", default=os.getenv("OPENAI_API_BASE"))
    parser.add_argument("--llm-api-key", default=os.getenv("OPENAI_API_KEY"))
    parser.add_argument("--llm-timeout", type=float, default=120.0)
    parser.add_argument("--log-level", default="INFO")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    logging.basicConfig(level=getattr(logging, args.log_level.upper(), logging.INFO), format="%(message)s")

    metric_names = _with_jev_dimension(
        [name.strip() for name in args.metrics.split(",") if name.strip()]
    )
    allowed = set(TARGET_METRICS) | {f"{name}_jev" for name in JEV_DIMENSION_METRICS}
    unknown = sorted(set(metric_names) - allowed)
    if unknown:
        raise ValueError(f"Unsupported metric(s): {unknown}. Supported: {sorted(allowed)}")

    client = Client(base_url=args.base_url)
    experiment_id = args.experiment_id or _discover_experiment_id(
        client,
        dataset_name=args.dataset_name,
        experiment_name=args.experiment_name,
        timeout=args.timeout,
    )

    header = client.experiments.get(experiment_id=experiment_id)
    project_name = args.project_name or header.get("project_name")
    experiment = get_experiment(experiment_id=experiment_id, client=client)
    dataset_name = _dataset_name_for_experiment(client, header, timeout=args.timeout)
    benchmark = _detect_benchmark(
        experiment,
        header,
        dataset_name=dataset_name or args.dataset_name,
        override=args.benchmark,
    )

    selected_metrics = _select_metrics(experiment, metric_names, force=args.force)
    if not selected_metrics:
        LOGGER.info("No extension metrics selected.")
        return

    if _metrics_require_spans(selected_metrics):
        spans_by_run_id = _fetch_spans_by_run_id(
            client,
            experiment,
            project_name=project_name,
            limit=args.span_limit,
            timeout=args.timeout,
        )
    else:
        spans_by_run_id = {}
        LOGGER.info("skip span fetch: selected metrics do not require spans")
    merge_upstream_eval_annotations(experiment)
    llm = _create_llm(args) if _metrics_require_llm(selected_metrics, benchmark=benchmark) else None
    evaluators = _build_evaluators(
        selected_metrics,
        llm=llm,
        spans_by_run_id=spans_by_run_id,
        benchmark=benchmark,
    )
    completed = None if args.force else _completed_metric_names_by_run(experiment)

    LOGGER.info(
        "evaluating experiment_id=%s project=%s metrics=%s dry_run=%s concurrency=%s",
        experiment_id,
        project_name,
        ",".join(selected_metrics),
        args.dry_run,
        args.concurrency,
    )
    if args.concurrency > 1:
        async_client = AsyncClient(base_url=args.base_url)

        async def _run_async() -> dict[str, Any]:
            return await async_evaluate_experiment(
                experiment=experiment,
                evaluators=evaluators,
                completed_by_run=completed,
                dry_run=args.dry_run,
                print_summary=True,
                timeout=args.timeout,
                concurrency=args.concurrency,
                client=async_client,
            )

        evaluated = asyncio.run(_run_async())
    else:
        evaluated = evaluate_experiment(
            experiment=experiment,
            evaluators=evaluators,
            completed_by_run=completed,
            dry_run=args.dry_run,
            print_summary=True,
            timeout=args.timeout,
            client=client,
        )
    LOGGER.info("done: total evaluation runs now=%s", len(evaluated.get("evaluation_runs", [])))


if __name__ == "__main__":
    main()
