"""AgentRunner for the AI knowledge base at kb.mywmk.website."""

import json
import os
from dataclasses import dataclass
from time import time_ns
from typing import Any

import httpx
from ageneval.task.core import AgentRunner, TaskInput, TaskTrace, ToolCall
from openinference.semconv.trace import (
    OpenInferenceMimeTypeValues,
    OpenInferenceSpanKindValues,
    SpanAttributes,
)
from opentelemetry import trace
from opentelemetry.trace import StatusCode

API_BASE = "https://kb.mywmk.website/api"
_STREAM_INTERRUPTED = "知识库问答连接在结束事件前断开。"
_tracer = trace.get_tracer(__name__)


class _RagStreamError(ValueError):
    """Only fixed, local diagnostics may be saved with a failed run."""


async def _read_rag_result(
    response: httpx.Response, events: list[tuple[int, dict[str, Any]]],
) -> tuple[dict[str, Any], int]:
    data: list[str] = []
    result = None
    result_received_at = 0
    async for line in response.aiter_lines():
        if line.startswith("data:"):
            data.append(line[5:].lstrip())
        elif not line and data:
            payload = "\n".join(data)
            data.clear()
            if payload == "[DONE]":
                if result is None:
                    raise _RagStreamError("知识库响应没有返回最终结果。")
                return result, result_received_at
            message = json.loads(payload)
            if message["type"] == "error":
                raise _RagStreamError("知识库服务返回问答错误。")
            if result is not None:
                raise _RagStreamError("知识库在最终结果后发送了额外事件。")
            if message["type"] == "event":
                event = {
                    "sequence": message["sequence"],
                    "kind": message["kind"],
                    "elapsed_ms": message["elapsed_ms"],
                }
                for key in ("final", "tool", "status"):
                    if isinstance(value := message["data"].get(key), (str, bool)):
                        event[key] = value
                events.append((time_ns(), event))
            if message["type"] == "result":
                result_received_at = time_ns()
                result = message
    raise _RagStreamError(_STREAM_INTERRUPTED)


@dataclass
class KnowledgeBaseAgent(AgentRunner):
    knowledge_base_ids: tuple[int, ...]
    access_token: str
    name: str = "kb.mywmk.website"

    async def run(self, task: TaskInput) -> TaskTrace:
        if set(task.initial_state) - {"rerank"} or task.initial_state.get("rerank", False) is not False:
            raise ValueError("该站点评测只支持固定知识库状态与关闭 rerank。")
        payload = {
            "query": task.instruction,
            "top_k": 8,
            "knowledge_base_ids": list(self.knowledge_base_ids),
            "allow_web": False,
            "rerank": False,
        }
        first_base = self.knowledge_base_ids[0]
        url = f"{API_BASE}/v1/knowledge/bases/{first_base}/rag/query/stream"
        headers = {"Accept": "text/event-stream", "Authorization": f"Bearer {self.access_token}"}
        arguments = json.dumps(payload, ensure_ascii=False)
        events: list[tuple[int, dict[str, Any]]] = []
        observation = {"scope": "outer", "complete": False, "source": "rag_sse"}
        with _tracer.start_as_current_span(
            "tool.rag_query",
            attributes={
                SpanAttributes.OPENINFERENCE_SPAN_KIND: OpenInferenceSpanKindValues.TOOL.value,
                SpanAttributes.TOOL_NAME: "rag_query",
                "a2e.tool_observation.scope": "outer",
                "a2e.tool_observation.complete": False,
                "a2e.tool_observation.source": "rag_sse",
                SpanAttributes.TOOL_PARAMETERS: arguments,
                SpanAttributes.INPUT_VALUE: arguments,
                SpanAttributes.INPUT_MIME_TYPE: OpenInferenceMimeTypeValues.JSON.value,
            },
        ) as span:
            async with httpx.AsyncClient(timeout=httpx.Timeout(90, connect=10)) as client:
                async with client.stream("POST", url, json=payload, headers=headers) as response:
                    if response.status_code in (401, 403):
                        raise PermissionError("知识库令牌无效或账号没有该知识库的访问权限。")
                    response.raise_for_status()
                    try:
                        result, result_received_at = await _read_rag_result(response, events)
                    except (_RagStreamError, httpx.ReadError, httpx.RemoteProtocolError) as exc:
                        reason = str(exc) if isinstance(exc, _RagStreamError) else _STREAM_INTERRUPTED
                        starts = sum(event["kind"] == "model_started" for _, event in events)
                        span.set_status(StatusCode.ERROR, reason)
                        return TaskTrace(
                            task_id=task.task_id,
                            agent_name=self.name,
                            status="error",
                            error=reason,
                            turns=starts,
                            tool_calls=(ToolCall(name="rag_query", arguments=payload, error=reason),),
                            raw={
                                "tool_observation": observation,
                                "execution_events": [event for _, event in events],
                                "model_activity": {
                                    "aggregate": True,
                                    "observed_starts": starts,
                                    "token_source": "unknown",
                                },
                            },
                        )

            usage = result.get("usage")
            actual_tokens = usage.get("actual_total_tokens") if isinstance(usage, dict) else None
            if type(actual_tokens) is not int or actual_tokens < 0:
                actual_tokens = None
            model_starts = [(at, event) for at, event in events if event["kind"] == "model_started"]
            token_source = "usage.actual_total_tokens" if actual_tokens is not None else "unknown"
            activity = {
                "aggregate": True,
                "observed_starts": len(model_starts),
                "token_source": token_source,
            }
            if model_starts:
                activity["duration_ms"] = (result_received_at - model_starts[0][0]) / 1_000_000
                # Aggregate the observed model activity window for the remote run.
                model_span = _tracer.start_span(
                    "llm.rag_model_activity",
                    start_time=model_starts[0][0],
                    attributes={
                        SpanAttributes.OPENINFERENCE_SPAN_KIND: OpenInferenceSpanKindValues.CHAIN.value,
                        SpanAttributes.LLM_MODEL_NAME: result["model"],
                        **{f"a2e.model_activity.{key}": value for key, value in activity.items()},
                        SpanAttributes.OUTPUT_VALUE: result["answer"],
                    },
                )
                try:
                    if actual_tokens is not None:
                        model_span.set_attribute("a2e.model_activity.total_tokens", actual_tokens)
                    for at, event in model_starts:
                        model_span.add_event("model_started", attributes=event, timestamp=at)
                finally:
                    model_span.end(end_time=result_received_at)

            succeeded = result["status"] == "completed"
            sources = [
                {"citation_id": source["citation_id"], "document": source["document_filename"]}
                for source in result["sources"]
                if source["source_type"] == "knowledge_base"
            ]
            tool_result = {"run_id": result["run_id"], "sources": sources}
            span.set_attribute(SpanAttributes.OUTPUT_VALUE, json.dumps(tool_result, ensure_ascii=False))
            span.set_attribute(SpanAttributes.OUTPUT_MIME_TYPE, OpenInferenceMimeTypeValues.JSON.value)
            span.set_status(StatusCode.OK if succeeded else StatusCode.ERROR)
        return TaskTrace(
            task_id=task.task_id,
            agent_name=self.name,
            status="ok" if succeeded else "error",
            turns=len(model_starts),
            final_answer=result["answer"],
            tool_calls=(
                ToolCall(
                    name="rag_query",
                    arguments=payload,
                    result=tool_result,
                ),
            ),
            raw={
                "final_state": {"rerank": False},
                "agent_model": result["model"],
                "evidence": sources,
                "tool_observation": observation,
                "model_activity": activity,
                "execution_events": [event for _, event in events],
                **({"total_token_usage": actual_tokens} if actual_tokens is not None else {}),
            },
        )


def build_agent() -> AgentRunner:
    id_values = os.getenv("A2E_KB_IDS", "").split(",")
    try:
        knowledge_base_ids = tuple(int(item.strip()) for item in id_values if item.strip())
    except ValueError as exc:
        raise ValueError("A2E_KB_IDS 必须为逗号分隔的数字 ID。") from exc
    access_token = os.getenv("A2E_KB_ACCESS_TOKEN", "").strip()
    if not (knowledge_base_ids and access_token):
        raise ValueError("访问测试知识库需要设置 A2E_KB_IDS 和 A2E_KB_ACCESS_TOKEN。")
    if any(value < 1 for value in knowledge_base_ids):
        raise ValueError("A2E_KB_IDS 必须为正整数。")
    if len(set(knowledge_base_ids)) != len(knowledge_base_ids):
        raise ValueError("A2E_KB_IDS 中的知识库 ID 不能重复。")
    return KnowledgeBaseAgent(knowledge_base_ids=knowledge_base_ids, access_token=access_token)
