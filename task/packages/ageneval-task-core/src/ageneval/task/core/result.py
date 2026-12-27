"""Result dataclasses returned by ``AgentRunner.run``."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

Status = Literal["ok", "error", "max_turns", "timeout"]
FAILED_STATUSES = ("error", "failed", "timeout", "max_turns", "cancelled")


@dataclass(frozen=True)
class ToolCall:
    """One tool invocation captured from an agent trajectory."""

    name: str
    arguments: Mapping[str, Any]
    result: Any = None
    error: str | None = None

    def __post_init__(self) -> None:
        if self.error:
            return
        if isinstance(self.result, Mapping) and self.result.get("error"):
            object.__setattr__(self, "error", str(self.result["error"]))
        elif isinstance(self.result, str) and self.result.lstrip().lower().startswith("error:"):
            object.__setattr__(self, "error", self.result.strip())


@dataclass(frozen=True)
class TaskTrace:
    """Framework-agnostic trace of a single agent run on one ``TaskInput``.

    A ``trace_id`` is supplied when the run was wrapped in an OpenTelemetry
    span (which is normal for runs going through ``ExperimentRunner``); it
    enables joining offline evaluator scores back to the a2e-recorded
    trace tree.
    """

    task_id: str
    agent_name: str
    status: Status
    turns: int
    tool_calls: Sequence[ToolCall] = field(default_factory=tuple)
    final_answer: str | None = None
    elapsed_seconds: float = 0.0
    trace_id: str | None = None
    error: str | None = None
    raw: Mapping[str, Any] = field(default_factory=dict)

    @property
    def execution_error(self) -> str | None:
        return self.error or (self.status if self.status in FAILED_STATUSES else None)

    @property
    def tool_observation(self) -> Mapping[str, Any]:
        """Absence is evidence only when the adapter declares complete coverage."""
        return self.raw.get("tool_observation", {
            "scope": "agent", "complete": False, "source": "TaskTrace.tool_calls",
        })
