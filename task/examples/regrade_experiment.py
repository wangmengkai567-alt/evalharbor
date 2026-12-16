"""Resume missing or failed primary annotations without executing the Agent."""

import argparse
import asyncio
import json

from a2e.client import AsyncClient
from ageneval.task.core import TaskInput, TaskTrace, ToolCall, platform_evaluator
from ageneval.task.runners import grader_for_dataset
from run_generated_experiment import GRADE_VERSION, _build_judge, _correctness, _grade_report


async def grade_generated_output(
    output: dict, input: dict, expected: dict, metadata: dict, agent: str, judge,
) -> dict:
    """Run the generated-dataset grader against the saved trace only."""
    task = TaskInput(
        task_id=metadata["task_id"],
        instruction=input["instruction"],
        initial_state=input["initial_state"],
    )
    trace = TaskTrace(
        task_id=task.task_id,
        agent_name=agent,
        status=output["status"],
        final_answer=output["final_answer"],
        turns=output["turns"],
        tool_calls=[ToolCall(**call) for call in output["tool_call_records"]],
        raw={
            "final_state": output["final_state"],
            "evidence": output["evidence"],
            "tool_observation": output["tool_observation"],
        },
    )
    return await _grade_report(task, trace, expected, judge)


async def regrade(experiment_id: str, base_url: str | None) -> None:
    experiments = AsyncClient(base_url=base_url).experiments
    experiment = await experiments.get(experiment_id=experiment_id)
    config = experiment["metadata"]
    metric = config.get("primary_metric")
    if not metric:
        raise ValueError("实验未记录主评分指标。无法自动补评。")

    async def generated(output: dict, input: dict, expected: dict, metadata: dict) -> dict:
        # Reuse the original decision after a write failure. Only retry a failed judge.
        report = _correctness(output)
        if not report.get("error") or expected["answer_mode"] != "rubric":
            return report
        if config.get("grading_version") != GRADE_VERSION:
            raise ValueError("历史实验须使用原判分协议重试。")
        judge = _build_judge(config["generator_model"])
        if judge.model != config["judge_model"]:
            raise ValueError("请使用实验原有的判分模型。")
        return await grade_generated_output(output, input, expected, metadata, config["agent"], judge)

    if config.get("dataset_source") == "generated":
        evaluator = generated
    else:
        spec = grader_for_dataset(config["dataset"])
        if metric != spec.id:
            raise ValueError("实验主评分与当前基准不匹配。")
        version = config.get("grading_version")
        if version is not None and version != spec.version:
            raise ValueError("请使用实验原有版本的主评分器。")
        evaluator = platform_evaluator(spec)
    await experiments.resume_evaluation(
        experiment_id=experiment_id,
        evaluators={metric: evaluator},
        concurrency=1,
        retries=0,
        timeout=90,
    )
    result = await experiments.get_outcome(experiment_id=experiment_id)
    print(json.dumps(result, ensure_ascii=False))
    if result["error"]:
        raise RuntimeError(result["error"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", required=True)
    parser.add_argument("--base-url")
    args = parser.parse_args()
    asyncio.run(regrade(args.experiment_id, args.base_url))
