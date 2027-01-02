"""Run a built-in dataset against the workspace's selected Agent."""

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path
from uuid import uuid4

from a2e.client import AsyncClient
from a2e.client.utils.config import get_base_url
from ageneval.task.core import platform_evaluator
from ageneval.task.runners import DATASETS, grader_for_dataset, sample_dataset
from agent_experiment import run_agent_cases
from configured_agent import configured_agent
from experiment_result import replay_selection
from run_experiment import _build_examples


async def main(result_file: Path) -> None:
    adapter = json.load(sys.stdin)["adapter"]
    agent = configured_agent(adapter)
    snapshot = json.loads(os.environ["A2E_WEB_SNAPSHOT"])
    benchmark = snapshot["dataset"]
    spec = grader_for_dataset(benchmark)
    if spec.factory or (spec.id, spec.version) != (
        snapshot["primary_metric"], snapshot["grading_version"],
    ):
        raise ValueError("Unsupported grader or version mismatch")
    endpoint = str(get_base_url())
    client = AsyncClient(base_url=endpoint)
    if replay_file := os.environ.get("A2E_REPLAY_FILE"):
        scope = json.loads(Path(replay_file).read_text(encoding="utf-8"))
        pinned = await client.datasets.get_dataset(
            dataset=scope["dataset_id"], version_id=scope["version_id"],
        )
        dataset = replay_selection(pinned, scope, snapshot)
        snapshot["sample_task_ids"] = scope["tasks"]
    else:
        source = DATASETS[benchmark]["load"](n=None)
        if len(source.tasks) != snapshot["available_n"]:
            raise ValueError("Benchmark sample count changed after preview")
        seed = snapshot["sample_seed"]
        selected, selection = sample_dataset(
            source, n=None if seed is None else snapshot["selected_n"],
            seed=None if seed is None else int(seed),
        )
        snapshot.update(selection.metadata())
        dataset = await client.datasets.create_dataset(
            name=f"{benchmark}-{uuid4().hex}", examples=_build_examples(selected.tasks),
        )
    await run_agent_cases(
        client=client, endpoint=endpoint, dataset=dataset, agent=agent,
        name=f"{benchmark} · {snapshot['agent']}", credentials=(adapter["access_token"],),
        snapshot=snapshot, evaluator=platform_evaluator(spec), result_file=result_file,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--result-file", type=Path, required=True)
    asyncio.run(main(parser.parse_args().result_file))
