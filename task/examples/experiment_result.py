"""Common completion protocol for built-in and published dataset runs."""

import json
import os
from pathlib import Path
from typing import Any

from a2e.client import AsyncClient
from a2e.client.resources.experiments.types import Experiment, RanExperiment


def redact_credentials(data: dict[str, Any]) -> dict[str, Any]:
    """Keep credentials out of adapter evidence and experiment metadata."""
    secrets = {
        value for key, value in os.environ.items()
        if key.endswith(("_API_KEY", "_ACCESS_TOKEN")) and value
    }

    def clean(value: Any) -> Any:
        if isinstance(value, dict):
            return {
                key: "[redacted]" if str(key).lower() in {
                    "api_key", "access_token", "authorization", "password", "secret"
                } else clean(item)
                for key, item in value.items()
            }
        if isinstance(value, (tuple, list)):
            return [clean(item) for item in value]
        if isinstance(value, str):
            for secret in secrets:
                value = value.replace(secret, "[redacted]")
        return value

    return clean(data)


def _write(path: Path, data: dict[str, Any]) -> None:
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    pending.replace(path)


def record_creation(path: Path | None, experiment: Experiment) -> None:
    if path:
        _write(
            path,
            {
                "experiment_id": experiment["id"],
                "dataset_version_id": experiment["dataset_version_id"],
            },
        )


async def finish_experiment(
    client: AsyncClient,
    experiment: RanExperiment,
    path: Path | None,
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
    if path:
        _write(path, result)
    print(json.dumps(result, ensure_ascii=False))
    if not path and result["error"]:
        raise RuntimeError(f"实验 {experiment_id} {result['error']}")
