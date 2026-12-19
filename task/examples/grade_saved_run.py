"""Recompute a primary grade from persisted evidence. Never instantiate an agent."""

import asyncio
import json
import sys

from ageneval.task.core import platform_evaluator
from ageneval.task.runners import grader_for_dataset
from experiment_result import redact_credentials


async def main() -> None:
    data = json.load(sys.stdin)
    output = data["output"]
    output.pop("grade_report", None)
    example = data["example"]
    expected = example["output"]
    if data["generated"]:
        from regrade_experiment import grade_generated_output
        from run_generated_experiment import GRADE_VERSION, PRIMARY_METRIC, _build_judge

        if (PRIMARY_METRIC, GRADE_VERSION) != (data["metric"], data["version"]):
            raise ValueError("Generated grader version mismatch")
        judge = None
        if expected["answer_mode"] == "rubric":
            judge = _build_judge(data["generator"], data.get("judge"))
        result = await grade_generated_output(
            output, example["input"], expected, example["metadata"], data["agent"], judge,
        )
    else:
        spec = grader_for_dataset(data["dataset"])
        if (spec.id, spec.version) != (data["metric"], data["version"]) or spec.factory:
            raise ValueError("Unsupported grader or version mismatch")
        result = await platform_evaluator(spec)(
            output=output, expected=expected, input=example["input"], metadata=example["metadata"],
        )
    print(json.dumps(redact_credentials(result), allow_nan=False))


if __name__ == "__main__":
    asyncio.run(main())
