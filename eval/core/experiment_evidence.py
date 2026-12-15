"""Discover saved experiments and read evidence for extension grading."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import datetime
from typing import Any

from a2e.client import Client
from a2e.client.exceptions import A2EException
from process_values.correct_eval import normalize_benchmark_name

from core.eval_common import _as_dict
from core.span_store import fetch_spans_by_trace_ids, sqlite_database_path

LOGGER = logging.getLogger("deal_server")


def _detect_benchmark(
    experiment: Mapping[str, Any],
    header: Mapping[str, Any],
    *,
    dataset_name: str | None = None,
    override: str | None = None,
) -> str:
    if override:
        return normalize_benchmark_name(override)

    experiment_metadata = _as_dict(experiment.get("experiment_metadata"))
    header_metadata = _as_dict(header.get("metadata"))
    candidates = (
        dataset_name,
        experiment_metadata.get("dataset"),
        experiment_metadata.get("benchmark"),
        header_metadata.get("dataset"),
        header_metadata.get("benchmark"),
    )
    for candidate in candidates:
        if candidate:
            return normalize_benchmark_name(candidate)
    return ""


def _dataset_name_for_experiment(
    client: Client,
    header: Mapping[str, Any],
    *,
    timeout: int,
) -> str:
    dataset_id = str(header.get("dataset_id") or "")
    if not dataset_id:
        return ""
    for dataset in client.datasets.list(timeout=timeout):
        if str(dataset.get("id") or "") == dataset_id:
            return str(dataset.get("name") or "")
    return ""


def _parse_datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value
    text = str(value or "")
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return datetime.min


def _discover_experiment_id(
    client: Client,
    *,
    dataset_name: str | None,
    experiment_name: str | None,
    timeout: int,
) -> str:
    candidates: list[dict[str, Any]] = []
    for dataset in client.datasets.list(timeout=timeout):
        dataset_id = str(dataset["id"])
        current_dataset_name = str(dataset.get("name") or "")
        if dataset_name and dataset_name not in current_dataset_name:
            continue
        for experiment in client.experiments.list(dataset_id=dataset_id, timeout=timeout):
            current_experiment_name = str(experiment.get("name") or "")
            if experiment_name and experiment_name not in current_experiment_name:
                continue
            candidates.append(dict(experiment))
    if not candidates:
        raise RuntimeError(
            "No experiment found. Pass --experiment-id, or adjust --dataset-name/--experiment-name."
        )
    candidates.sort(key=lambda item: _parse_datetime(item.get("created_at")), reverse=True)
    selected = candidates[0]
    LOGGER.info(
        "selected experiment id=%s name=%s created_at=%s",
        selected.get("id"),
        selected.get("name"),
        selected.get("created_at"),
    )
    return str(selected["id"])


def _fetch_spans_by_run_id(
    client: Client,
    experiment: Mapping[str, Any],
    *,
    project_name: str | None,
    limit: int,
    timeout: int,
) -> dict[str, list[Mapping[str, Any]]]:
    if not project_name:
        LOGGER.warning("project_name is missing; span-backed metrics will use task output only")
        return {}

    run_specs: list[tuple[str, str]] = []
    for run in experiment.get("task_runs", []):
        run_dict = _as_dict(run)
        trace_id = run_dict.get("trace_id")
        run_id = run_dict.get("id")
        if trace_id and run_id:
            run_specs.append((str(trace_id), str(run_id)))
    if not run_specs:
        return {}

    spans_by_trace_id: dict[str, list[Mapping[str, Any]]] = {}
    api_failed = False
    for trace_id, _ in run_specs:
        if trace_id in spans_by_trace_id:
            continue
        try:
            spans = client.spans.get_spans(
                project_identifier=project_name,
                trace_ids=[trace_id],
                limit=limit,
                timeout=timeout,
            )
            spans_by_trace_id[trace_id] = spans
        except A2EException as exc:
            api_failed = True
            LOGGER.warning(
                "span HTTP API unavailable (%s); falling back to sqlite span store if configured",
                exc,
            )
            break
        except Exception as exc:
            api_failed = True
            LOGGER.warning(
                "span HTTP fetch failed (%s: %s); falling back to sqlite span store if configured",
                type(exc).__name__,
                exc,
            )
            break

    if api_failed or not spans_by_trace_id:
        db_path = sqlite_database_path()
        if db_path:
            trace_ids = [trace_id for trace_id, _ in run_specs]
            spans_by_trace_id = fetch_spans_by_trace_ids(
                trace_ids,
                limit_per_trace=limit,
                db_path=db_path,
            )
            loaded = sum(len(spans) for spans in spans_by_trace_id.values())
            LOGGER.info(
                "loaded %s span(s) for %s trace(s) from sqlite fallback (%s)",
                loaded,
                len(spans_by_trace_id),
                db_path,
            )
        elif api_failed:
            LOGGER.warning("sqlite span fallback unavailable; span-backed metrics will use task output only")
            return {}

    return {run_id: spans_by_trace_id.get(trace_id, []) for trace_id, run_id in run_specs}
