"""Validate workspace selections and build invocations for the two runners."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PositiveInt

from a2e.server.generated_adapters import AdapterId, GeneratedAdapter
from a2e.server.model_profiles import ProfileChoice, ResolvedProfile, snapshot

WORKSPACE_RUN_OPTIONS = {"mmlu": ["agno", "langgraph"], "mmlu-pro": ["agno", "langgraph"]}


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: AdapterId
    model_profile: ProfileChoice | None = None
    n: PositiveInt | Literal["all"] = 1
    domain: str | None = None
    model: str | None = None
    api_base: str | None = Field(default=None, repr=False)
    api_key: str | None = Field(default=None, repr=False)


class GeneratedRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: AdapterId
    model_profile: ProfileChoice | None = None
    judge_profile: ProfileChoice | None = None
    version_id: str = Field(min_length=1)
    n: Literal["all"] = "all"


ExperimentRunRequest = RunRequest | GeneratedRunRequest


@dataclass(frozen=True)
class ExperimentCommand:
    script: str
    arguments: tuple[str, ...]
    overrides: dict[str, str] = field(default_factory=dict, repr=False)
    version_id: str | None = None
    snapshot: dict[str, Any] = field(default_factory=dict)


def benchmark_command(
    request: RunRequest, target: ResolvedProfile | None = None,
) -> ExperimentCommand:
    args = [f"--dataset={request.dataset}", f"--agent={request.agent}", f"--n={request.n}"]
    if request.domain:
        args.append(f"--domain={request.domain}")
    if request.model:
        args.append(f"--model={request.model}")
    overrides = {}
    if request.api_base:
        overrides["OPENAI_API_BASE"] = request.api_base
    if request.api_key:
        overrides["OPENAI_API_KEY"] = request.api_key
    metadata: dict[str, Any] = {"agent": request.agent}
    if target:
        overrides.update(target.environment())
        metadata["model_profile"] = snapshot(target.profile)
    return ExperimentCommand("run_experiment.py", tuple(args), overrides, snapshot=metadata)


def generated_command(
    request: GeneratedRunRequest, adapter: GeneratedAdapter,
    target: ResolvedProfile | None, judge: ResolvedProfile | None,
) -> ExperimentCommand:
    metadata: dict[str, Any] = {"agent": adapter.label, "agent_adapter_id": request.agent}
    overrides = {}
    if target:
        overrides.update(target.environment())
        metadata["model_profile"] = snapshot(target.profile)
    if judge:
        overrides.update(judge.environment())
        metadata["judge_profile"] = snapshot(judge.profile)
    return ExperimentCommand(
        "run_generated_experiment.py",
        (
            f"--dataset-id={request.dataset}",
            f"--version-id={request.version_id}",
            f"--agent={adapter.entrypoint}",
            f"--adapter-id={request.agent}",
            f"--adapter-label={adapter.label}",
        ),
        overrides=overrides, version_id=request.version_id, snapshot=metadata,
    )
