"""Sierra-style τ-bench conversation around an unchanged agent harness."""

from __future__ import annotations

import asyncio
import json
import os
import time

from ageneval.task.core.agent import AgentRunner
from ageneval.task.core.dataset import TaskInput
from ageneval.task.core.result import TaskTrace, ToolCall
from ageneval.task.datasets.tau_bench.runtime import WRITE_TOOLS, _is_tool_error
from ageneval.task.datasets.tau_bench.user_sim import STOP_TOKEN, NaiveUserSimulationEnv, load_user

_LOOKUP_TOOLS = {
    "get_order_details",
    "get_product_details",
    "get_user_details",
    "get_reservation_details",
}


def wrap_tau_official_session(
    agent: AgentRunner,
    *,
    user_strategy: str | None = None,
    user_model: str | None = None,
    user_error_policy: str = "fail",
    max_responds: int | None = None,
) -> AgentRunner:
    if isinstance(agent, TauOfficialSession):
        return agent
    return TauOfficialSession(
        inner=agent,
        user_strategy=user_strategy,
        user_model=user_model,
        user_error_policy=user_error_policy,
        max_responds=max_responds,
    )


class TauOfficialSession(AgentRunner):
    """Run one user-sim conversation by reusing the same agent and task state."""

    def __init__(
        self,
        inner: AgentRunner,
        *,
        user_strategy: str | None = None,
        user_model: str | None = None,
        user_error_policy: str = "fail",
        max_responds: int | None = None,
    ) -> None:
        if user_error_policy != "fail":
            raise ValueError("user_error_policy must be 'fail'")
        if max_responds is not None and max_responds < 1:
            raise ValueError("max_responds must be positive")
        self.inner = inner
        self.user_strategy = user_strategy
        self.user_model = user_model
        self.user_error_policy = user_error_policy
        self.max_responds = max_responds or _max_responds()
        self.name = getattr(inner, "name", "tau-session")
        self.binding = getattr(inner, "binding", None)

    async def run(self, task: TaskInput) -> TaskTrace:
        start = time.perf_counter()
        state = task.initial_state
        if not isinstance(state, dict):
            state = dict(state or {})
        user = (
            load_user(self.user_strategy, self.user_model)
            if self.user_model
            else load_user(self.user_strategy)
        )
        try:
            opening = await asyncio.to_thread(user.reset, (task.instruction or "").strip())
        except Exception as exc:
            return TaskTrace(
                task_id=task.task_id,
                agent_name=self.name,
                status="error",
                turns=0,
                elapsed_seconds=time.perf_counter() - start,
                error=f"tau user simulator reset failed: {exc}"[:1000],
            )

        if STOP_TOKEN in opening:
            return TaskTrace(
                task_id=task.task_id,
                agent_name=self.name,
                status="error",
                error="User simulator stopped before the first agent turn",
                turns=0,
                final_answer=opening,
                elapsed_seconds=time.perf_counter() - start,
                raw={"tau_user_strategy": type(user).__name__, "tau_responds": 0},
            )

        transcript: list[tuple[str, str]] = [("customer", opening)]
        tools: list[ToolCall] = []
        complete = True
        final = ""
        turns = 0
        error: str | None = None
        status = "ok"

        for _ in range(self.max_responds):
            inner_task = TaskInput(
                task_id=task.task_id,
                instruction=_agent_visible(transcript),
                initial_state=state,
                metadata=dict(task.metadata or {}),
            )
            try:
                trace = await self.inner.run(inner_task)
            except Exception as exc:
                error = str(exc)[:1000]
                status = "error"
                break

            turns += int(trace.turns or 0)
            complete = complete and trace.tool_observation.get("complete") is True
            for tool_call in trace.tool_calls:
                tools.append(tool_call)
                transcript.append(("tool", _tool_line(tool_call)))

            text = (trace.final_answer or "").strip()
            if text:
                final = text
                transcript.append(("agent", text))

            if trace.status != "ok" or trace.error:
                status = trace.status
                error = trace.error or f"Agent ended with status {trace.status}"
                break
            if not text:
                status, error = "error", "Agent returned an empty response"
                break
            if isinstance(user, NaiveUserSimulationEnv) and _has_successful_write(tools):
                break
            if any(
                call.name == "transfer_to_human_agents" and not call.error
                for call in trace.tool_calls
            ):
                break
            try:
                next_user = (await asyncio.to_thread(user.step, text) or "").strip()
            except Exception as exc:
                error = f"tau user simulator step failed: {exc}"[:1000]
                status = "error"
                break
            if not next_user:
                status, error = "error", "User simulator returned an empty response"
                break
            if STOP_TOKEN in next_user:
                break
            transcript.append(("customer", next_user))
        else:
            status = "max_turns"

        from ageneval.task.datasets.tau_bench.reward import data_hash

        tau_db = state.get("__tau_db__")
        if status == "ok" and (not turns or not final):
            status, error = "error", "Agent did not produce a final response"
        if status == "ok" and tau_db is None:
            from ageneval.task.datasets.tau_bench.runtime import ensure_db

            domain = "airline" if task.metadata.get("domain") == "airline" else "retail"
            tau_db = ensure_db(state, domain)
        return TaskTrace(
            task_id=task.task_id,
            agent_name=self.name,
            status=status,  # type: ignore[arg-type]
            turns=turns,
            tool_calls=tuple(tools),
            final_answer=final or None,
            elapsed_seconds=time.perf_counter() - start,
            error=error,
            raw={
                "tool_observation": {
                    "scope": "agent",
                    "complete": complete and status == "ok" and not error,
                    "source": "TaskTrace.tool_calls",
                },
                "tau_user_strategy": type(user).__name__,
                "tau_user_model": self.user_model,
                "tau_user_error_policy": self.user_error_policy,
                "tau_responds": sum(1 for role, _ in transcript if role == "customer"),
                "tau_hidden_instruction": True,
                "tau_write": _has_successful_write(tools),
                "tau_domain": state.get("__tau_domain__"),
                "tau_data_hash": data_hash(tau_db) if isinstance(tau_db, dict) else None,
                "tau_spoken": " ".join(
                    text for role, text in transcript if role == "agent"
                ),
            },
        )


def _max_responds() -> int:
    return max(1, int(os.environ.get("A2E_TAU_MAX_RESPONDS", "12")))


def _has_successful_write(tools: list[ToolCall]) -> bool:
    return any(
        call.name in WRITE_TOOLS
        and not call.error
        and not _is_tool_error(call.result)
        for call in tools
    )


def _tool_line(tool_call: ToolCall) -> str:
    args = tool_call.arguments if isinstance(tool_call.arguments, dict) else {}
    try:
        rendered_args = ", ".join(f"{key}={args[key]!r}" for key in list(args)[:8])
    except Exception:
        rendered_args = str(args)[:200]
    if tool_call.result is None:
        result = ""
    elif isinstance(tool_call.result, str):
        result = tool_call.result
    else:
        result = json.dumps(tool_call.result, default=str)
    extra = ""
    if tool_call.name == "get_order_details" and isinstance(tool_call.result, dict):
        item_ids = [
            str(item.get("item_id"))
            for item in tool_call.result.get("items") or ()
            if isinstance(item, dict) and item.get("item_id")
        ]
        if item_ids:
            extra = f" item_ids_on_order={item_ids}"
    limit = 4000 if tool_call.name in _LOOKUP_TOOLS else 400
    if len(result) > limit:
        result = result[:limit] + "…"
    error = f" error={tool_call.error}" if tool_call.error else ""
    return f"{tool_call.name}({rendered_args}) -> {result}{extra}{error}"


def _agent_visible(transcript: list[tuple[str, str]]) -> str:
    if len(transcript) == 1 and transcript[0][0] == "customer":
        return transcript[0][1]
    lines = [
        "Continue this customer-service conversation. The customer script is "
        "hidden; only the lines below are visible. Call tools when needed and "
        "reuse prior [Tool] results instead of repeating calls.",
        "",
    ]
    for role, text in transcript:
        if role == "customer":
            lines.append(f"Customer: {text}")
        elif role == "agent":
            lines.append(f"Agent: {text}")
        else:
            lines.append(f"[Tool] {text}")
    lines.append("")
    lines.append("Respond to the latest Customer line.")
    return "\n".join(lines)


__all__ = ["TauOfficialSession", "wrap_tau_official_session"]
