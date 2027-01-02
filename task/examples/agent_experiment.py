"""Execute selected dataset examples through the configured Agent contract."""

import asyncio
from collections.abc import Awaitable, Callable
from contextlib import ExitStack
from pathlib import Path
from typing import Any

from a2e.client import AsyncClient
from a2e.client.resources.datasets import Dataset
from a2e.client.resources.experiments.types import Experiment, ExperimentEvaluator
from a2e.client.utils.config import get_env_client_headers
from ageneval.task.core import AgentRunner, TaskInput, TaskTrace, setup_instrumentation
from ageneval.task.core.instrumentation import shutdown
from configured_agent import AgentExecutionError
from experiment_result import finish_experiment, record_creation, redact_credentials
from kb_mywmk_agent import RAG_TOP_K, KnowledgeBaseAgent
from rag_metrics import rag_end_to_end_latency_ms, rag_recall_at_k, rag_ttft_ms


async def run_agent_cases(
    *, client: AsyncClient, endpoint: str, dataset: Dataset, agent: AgentRunner,
    name: str, snapshot: dict[str, Any], credentials: tuple[str | None, ...],
    evaluator: ExperimentEvaluator, result_file: Path | None,
    grade: Callable[[TaskInput, TaskTrace, dict], Awaitable[dict]] | None = None,
) -> None:
    timeout = snapshot["timeout"]

    async def run_case(input: dict, expected: dict, metadata: dict) -> dict:
        task = TaskInput(
            task_id=metadata["task_id"],
            instruction=input["instruction"],
            initial_state=input["initial_state"],
        )
        try:
            trace = await asyncio.wait_for(agent.run(task), timeout=timeout)
        except TimeoutError:
            return {"status": "timeout", "error": "Agent 执行超时。"}
        except AgentExecutionError as exc:
            return {"status": "error", "error": str(exc)}
        except Exception as exc:
            return {"status": "error", "error": f"Agent 执行失败 ({type(exc).__name__})"}
        return redact_credentials({
            "final_answer": trace.final_answer,
            "status": trace.status,
            "turns": trace.turns,
            "tool_calls": [call.name for call in trace.tool_calls],
            "tool_observation": dict(trace.tool_observation),
            "tool_call_records": [
                {
                    "name": call.name,
                    "arguments": dict(call.arguments),
                    "result": call.result,
                    "error": call.error,
                }
                for call in trace.tool_calls
            ],
            "final_state": trace.raw.get("final_state"),
            "evidence": trace.raw.get("evidence"),
            "error": trace.error,
            **({"grade_report": await grade(task, trace, expected)} if grade else {}),
            **{
                field: trace.raw[field]
                for field in ("execution_events", "total_token_usage", "model_activity", "rag_measurements")
                if field in trace.raw
            },
        }, *credentials)

    is_rag = isinstance(agent, KnowledgeBaseAgent)
    evaluators: dict[str, ExperimentEvaluator] = {snapshot["primary_metric"]: evaluator}
    if is_rag:
        evaluators.update(
            rag_recall_at_k=rag_recall_at_k,
            rag_ttft_ms=rag_ttft_ms,
            rag_end_to_end_latency_ms=rag_end_to_end_latency_ms,
        )
    with ExitStack() as tracing:
        def start_tracing(created: Experiment) -> None:
            record_creation(result_file, created)
            if (
                created.get("dataset_id") != dataset.id
                or created.get("dataset_version_id") != dataset.version_id
            ):
                raise RuntimeError("创建的实验与提交的测试集或版本不一致。")
            assigned_project = created["project_name"]
            if not assigned_project:
                raise RuntimeError("The server did not assign an experiment project")
            provider = setup_instrumentation(
                project_name=assigned_project,
                endpoint=endpoint,
                headers=get_env_client_headers(),
                batch=True,
            )
            tracing.callback(shutdown, provider)

        experiment = await client.experiments.run_experiment(
            dataset=dataset,
            task=run_case,
            evaluators=evaluators,
            experiment_name=name,
            experiment_metadata=redact_credentials({
                **snapshot,
                "timeout_seconds": timeout,
                "experiment_label": name,
                **({"rag_recall_k": RAG_TOP_K} if is_rag else {}),
            }, *credentials),
            concurrency=snapshot["concurrency"],
            timeout=timeout + snapshot.get("judge_timeout", 0) + 30,
            retries=0,
            print_summary=False,
            on_experiment_created=start_tracing,
        )
    await finish_experiment(
        client, experiment, result_file, expected_version_id=dataset.version_id
    )
