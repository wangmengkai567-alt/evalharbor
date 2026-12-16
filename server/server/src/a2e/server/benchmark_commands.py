"""Validate workspace selections and build invocations for the two runners."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from a2e.server.generated_adapters import AdapterId, GeneratedAdapter
from a2e.server.model_profiles import ProfileChoice, ResolvedProfile, snapshot

MODEL_BUDGETS = ("max_turns", "max_tokens", "llm_timeout", "run_deadline")
PositiveCount = Annotated[int, Field(strict=True, gt=0, le=2**53 - 1)]
Seconds = Annotated[float, Field(strict=True, gt=0, allow_inf_nan=False)]
FilterName = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")]


def invalid(field: str, message: str) -> HTTPException:
    return HTTPException(422, message, headers={"X-Run-Field": field})


class ExtensionSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    groups: list[str] = Field(default_factory=list, max_length=6)
    metrics: list[str] = Field(default_factory=list, max_length=31)
    judge_profile: ProfileChoice | None = None


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: AdapterId
    extensions: ExtensionSelection | None = None
    model_profile: ProfileChoice | None = None
    n: PositiveCount | Literal["all"] = 1
    project_name: Annotated[str, StringConstraints(
        strip_whitespace=True, min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]+$",
    )] | None = None
    sample_seed: int | None = Field(None, strict=True, ge=0, le=2**63 - 1)
    domain: Literal["retail", "airline"] | None = None
    task_ids: list[FilterName] = Field(default_factory=list, max_length=100)
    exclude_categories: list[FilterName] = Field(default_factory=list, max_length=100)
    concurrency: PositiveCount | None = None
    timeout: PositiveCount | None = None
    run_deadline: Seconds | None = None
    max_turns: PositiveCount | None = None
    max_tokens: PositiveCount | None = None
    llm_timeout: Seconds | None = None
    model: str | None = None
    api_base: str | None = Field(default=None, repr=False)
    api_key: str | None = Field(default=None, repr=False)

    @field_validator("sample_seed", mode="before")
    @classmethod
    def parse_seed(cls, value: Any) -> Any:
        # Browsers send decimal text to preserve all 63 bits.
        if isinstance(value, str) and len(value) <= 19 and value.isascii() and value.isdecimal():
            return int(value)
        return value

    @field_validator("task_ids", "exclude_categories")
    @classmethod
    def unique_filters(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("重复筛选项")
        return values


class GeneratedRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset: str
    agent: AdapterId
    extensions: ExtensionSelection | None = None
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
    replay: dict[str, Any] | None = None


def benchmark_command(
    request: RunRequest, target: ResolvedProfile | None, row: dict[str, Any], job_id: str,
) -> ExperimentCommand:
    args = [f"--dataset={request.dataset}", f"--agent={request.agent}", f"--n={request.n}"]
    settings = row["settings"]
    seed = request.sample_seed
    if request.n != "all":
        if seed is None:
            # One automatic seed per random submission UUID, stable across preview and retries.
            seed = int(job_id, 16) & (2**63 - 1)
        args.append(f"--sample-seed={seed}")
    project = request.project_name or f"a2e-{request.dataset}-{request.agent}-{job_id}"
    args.append(f"--project-name={project}")
    sources = dict(settings["sources"])
    budgets = {}
    for name in ("concurrency", "timeout", *MODEL_BUDGETS):
        value = getattr(request, name)
        if value is not None:
            args.append(f"--{name.replace('_', '-')}={value}")
        sources.setdefault(name, "cli" if value is not None else "runner")
        budgets[name] = settings[name] if value is None else value
    if request.domain:
        args.append(f"--domain={request.domain}")
    args.extend(f"--task-id={item}" for item in request.task_ids)
    args.extend(f"--exclude-category={item}" for item in request.exclude_categories)
    if request.model:
        args.append(f"--model={request.model}")
    overrides = {"HF_HUB_OFFLINE": "1", "OPENAI_AGENTS_DISABLE_TRACING": "true"}
    if request.api_base:
        overrides["OPENAI_API_BASE"] = request.api_base
    if request.api_key:
        overrides["OPENAI_API_KEY"] = request.api_key
    metadata: dict[str, Any] = {
        "agent": request.agent, "dataset": request.dataset, "project_name": project,
        "project_source": "cli" if request.project_name else "auto",
        "model": target.profile.model if target else request.model or os.getenv("A2E_MODEL"),
        "sample_seed": str(seed) if seed is not None else None,
        "seed_source": None if seed is None else "auto" if request.sample_seed is None else "cli",
        "sampling_strategy": "all" if request.n == "all" else "random",
        "selected_n": row["samples"] if request.n == "all" else request.n,
        "available_n": row["samples"], "data_source": row["source"],
        "primary_metric": row["grader"]["id"], "grading_version": row["grader"]["version"],
        "budget_sources": sources, **budgets,
        **request.model_dump(
            include={"domain", "task_ids", "exclude_categories"}, exclude_defaults=True,
        ),
    }
    if target:
        overrides.update(target.environment())
        metadata["model_profile"] = snapshot(target.profile)
    return ExperimentCommand("run_experiment.py", tuple(args), overrides, snapshot=metadata)


def generated_command(
    request: GeneratedRunRequest, adapter: GeneratedAdapter,
    target: ResolvedProfile | None, judge: ResolvedProfile | None,
    requirements: dict[str, Any], settings: dict[str, Any],
) -> ExperimentCommand:
    metadata: dict[str, Any] = {
        "agent": adapter.label, "agent_adapter_id": request.agent,
        "dataset": request.dataset, "requested_dataset_version_id": request.version_id,
        "project_name": requirements["project_name"], "project_source": "dataset",
        "sampling_strategy": "all", "selected_n": requirements["samples"],
        "available_n": requirements["samples"], **settings,
        "budget_sources": {"concurrency": "runner", "timeout": "runner"},
    }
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
