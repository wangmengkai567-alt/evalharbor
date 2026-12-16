"""Common completion protocol for built-in and published dataset runs."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from a2e.client import AsyncClient
    from a2e.client.resources.experiments.types import Experiment, RanExperiment


def replay_selection(dataset: Any, scope: dict[str, Any], snapshot: dict[str, Any]) -> Any:
    if dataset.id != scope["dataset_id"] or dataset.version_id != scope["version_id"]:
        raise ValueError("重试测试集或版本不一致")
    selected = dataset.select_examples(scope["examples"])
    if [row["metadata"]["task_id"] for row in selected.examples] != scope["tasks"]:
        raise ValueError("重试样本编号与版本不一致")
    snapshot["replay_example_ids"] = scope["ids"]
    return selected


def redact_credentials(data: dict[str, Any], *credentials: str | None) -> dict[str, Any]:
    """Keep credentials out of adapter evidence and experiment metadata."""

    def sensitive(key: str) -> bool:
        name = key.lower().replace("-", "_")
        return name.rsplit("_", 1)[-1] in {
            "apikey", "token", "authorization", "password", "secret",
        } or name == "api_key" or name.endswith("_api_key")

    secrets = {value for value in credentials if value}
    secrets.update(value for key, value in os.environ.items() if value and sensitive(key))
    ordered = sorted(secrets, key=len, reverse=True)

    def clean(value: Any) -> Any:
        if isinstance(value, dict):
            return {
                key: "[redacted]" if sensitive(str(key)) else clean(item)
                for key, item in value.items()
            }
        if isinstance(value, (tuple, list)):
            return [clean(item) for item in value]
        if isinstance(value, str):
            for secret in ordered:
                value = value.replace(secret, "[redacted]")
        return value

    return clean(data)


def _serialize(data: dict[str, Any], path: Path | None) -> str:
    """Write the same JSON that the runner reports on stdout."""
    payload = json.dumps(data, ensure_ascii=False)
    if path:
        pending = path.with_suffix(".tmp")
        pending.write_text(payload, encoding="utf-8")
        pending.replace(path)
    return payload


def record_creation(path: Path | None, experiment: Experiment) -> None:
    if path:
        _serialize(
            {
                "experiment_id": experiment["id"],
                "dataset_version_id": experiment.get("dataset_version_id"),
            },
            path,
        )


async def finish_experiment(
    client: AsyncClient,
    experiment: RanExperiment,
    path: Path | None,
    *,
    expected_version_id: str | None = None,
) -> None:
    experiment_id = experiment["experiment_id"]
    result = await client.experiments.get_outcome(experiment_id=experiment_id)
    summary = result["summary"]
    submitted = {
        evaluation.experiment_run_id
        for evaluation in experiment["evaluation_runs"]
        if evaluation.name == summary["metric"]
    }
    run_ids = {run["id"] for run in experiment["task_runs"]}
    unconfirmed = sorted(run_ids - submitted)
    summary["submitted"] = len(submitted & run_ids)
    summary["unconfirmed"] = len(unconfirmed)
    summary["unconfirmed_run_ids"] = unconfirmed[:20]
    payload = _serialize(result, path)
    if expected_version_id is not None and result.get("dataset_version_id") != expected_version_id:
        raise RuntimeError("自建实验结果缺少版本或与提交版本不一致。")
    print(payload)
    if not path and result["error"]:
        raise RuntimeError(f"实验 {experiment_id} {result['error']}")
