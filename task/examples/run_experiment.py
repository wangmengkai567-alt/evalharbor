"""Generic A2E experiment runner — pick a dataset and agent.

Each benchmark owns and automatically runs its primary grader:

    uv run --frozen python examples/run_experiment.py --list
    uv run --frozen python examples/run_experiment.py \\
        --dataset mmlu --agent langgraph

A2E UI will show the result under Datasets + Experiments at
http://localhost:6006 .
"""

from __future__ import annotations

import argparse
import asyncio
import atexit
import json
import logging
import os
import sys
import uuid
from pathlib import Path
from typing import Any

from ageneval.task.core import (
    platform_evaluator,
    setup_instrumentation,
)
from ageneval.task.runners import (
    AGENTS,
    DATASETS,
    DEFAULT_SAMPLE_SIZE,
    apply_run_settings,
    build_experiment_metadata,
    build_run_identity,
    format_run_settings,
    framework_for_agent,
    grader_for_dataset,
    list_registries,
    resolve_run_settings,
    sample_dataset,
)
from ageneval.task.runners.settings import (
    DEFAULT_CONCURRENCY,
    DEFAULT_TASK_TIMEOUT,
    agent_turn_limits,
)

logger = logging.getLogger(__name__)

_JUDGE_SECONDS = 60
_SHUTDOWN_SECONDS = 30
_UPLOAD_SECONDS = 45


def _build_examples(tasks):
    rows = []
    for t in tasks:
        meta = {**dict(t.metadata), "task_id": t.task_id}
        # Sandbox datasets carry their per-task sandbox spec on TaskInput.sandbox;
        # round-trip it through metadata so the sandbox task_fn can rebuild it.
        if t.sandbox is not None:
            meta["sandbox"] = dict(t.sandbox)
        rows.append(
            {
                "input": {"instruction": t.instruction, "initial_state": dict(t.initial_state)},
                "output": {
                    "expected_outputs": list(t.expected_outputs),
                    "expected_actions": list(t.expected_actions),
                },
                "metadata": meta,
            }
        )
    return rows


def _make_process_task_fn(
    *,
    dataset_name: str,
    harness: str,
    bind_kwargs: dict[str, Any],
    resolved_model: Any,
    run_budget: dict[str, int | float],
    pass_api_key: bool,
    project_name: str,
    endpoint: str | None,
    timeout_seconds: int,
    run_id: str,
    run_root: Path,
    grader_spec: Any,
):
    """Build an a2e-client task callback backed by one process per example."""
    from ageneval.task.orchestrator.process import TrialProcessRunner
    from ageneval.task.orchestrator.schema import LifecycleEvent
    from experiment_result import redact_credentials

    script = Path(__file__).resolve().with_name("run_isolated_trial.py")

    async def task_fn(input: dict, expected: dict, metadata: dict) -> dict:
        from opentelemetry.propagate import inject

        task_id = str(metadata.get("task_id") or "unknown")
        trial_id = f"legacy-{task_id}-{uuid.uuid4().hex[:12]}"
        trace_context: dict[str, str] = {}
        inject(trace_context)

        async def lifecycle(_event: LifecycleEvent, _attempt: int | None) -> None:
            return None

        runner = TrialProcessRunner(
            script=script,
            cancellation_grace_seconds=_SHUTDOWN_SECONDS,
            lifecycle=lifecycle,
        )
        result = await runner.run(
            payload={
                "cell": {
                    "campaign_id": run_id,
                    "cell_id": f"legacy-{run_id}",
                    "benchmark": dataset_name,
                    "harness": harness,
                    "retry": {"max_retries": 0},
                },
                "trial": {
                    "trial_id": trial_id,
                    "task_id": task_id,
                    "repetition": 1,
                },
                "task": {
                    "task_id": task_id,
                    "instruction": input.get("instruction", ""),
                    "initial_state": input.get("initial_state", {}),
                    "expected_actions": expected.get("expected_actions") or [],
                    "expected_outputs": expected.get("expected_outputs") or [],
                    "metadata": metadata,
                    "sandbox": metadata.get("sandbox"),
                },
                "benchmark": {
                    "id": dataset_name,
                    "domain": bind_kwargs.get("domain"),
                    "graders": [
                        {
                            "id": grader_spec.id,
                            "mode": grader_spec.mode,
                            "required": grader_spec.required,
                            "model": None,
                        }
                    ],
                },
                "profile": resolved_model.profile.public_dict(),
                "base_url": resolved_model.base_url,
                "project_name": project_name,
                "otel_endpoint": endpoint,
                "attempt": 1,
                "timeout_seconds": timeout_seconds,
                "judge_timeout_seconds": _JUDGE_SECONDS,
                "run_budget": run_budget,
                "pass_api_key": pass_api_key,
                "trace_context": trace_context,
            },
            resolved_model=resolved_model,
            python=sys.executable,
            pythonpath="",
            stderr_path=(
                run_root / "trials" / trial_id / "attempts" / "1" / "stderr.log"
            ),
            result_path=(
                run_root
                / "trials"
                / trial_id
                / "attempts"
                / "1"
                / "process-result.json"
            ),
            timeout_seconds=timeout_seconds + _JUDGE_SECONDS + _SHUTDOWN_SECONDS,
        )
        output = dict(result.output)
        if result.grades:
            output["grade_report"] = result.grades[0].model_dump(
                mode="json",
                exclude_none=False,
            )
        output.setdefault("trace_id", result.trace_id)
        if result.error_type != "GraderError" and result.error:
            output["error"] = result.error
        if not output.get("status") and result.status == "failed":
            output["status"] = "timeout" if result.error_type == "TimeoutError" else "failed"
        return redact_credentials(output, resolved_model.api_key.get_secret_value())

    return task_fn


def _sandbox_outer_timeout(tasks: list[Any], buffer_seconds: int = 300) -> int:
    """Cover one task's agent + verifier budgets without premature replay."""
    budgets = [
        float(task.metadata.get("agent_timeout_sec") or 1800)
        + float(task.metadata.get("verifier_timeout_sec") or 1800)
        for task in tasks
    ]
    return int(max(budgets, default=3600) + buffer_seconds)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--list",
        action="store_true",
        help="list available datasets, agents, and benchmark graders",
    )
    parser.add_argument("--dataset", default=None, help=f"one of {sorted(DATASETS)}")
    parser.add_argument("--agent", default="agno", help=f"one of {sorted(AGENTS)}")
    parser.add_argument(
        "--n",
        default=str(DEFAULT_SAMPLE_SIZE),
        help=f"number of cases to sample, or all (default: {DEFAULT_SAMPLE_SIZE})",
    )
    parser.add_argument("--result-file", type=Path, help="write the experiment result as JSON")
    parser.add_argument(
        "--sample-seed",
        type=int,
        default=None,
        help="seed for reproducible random sampling; omitted generates and records one",
    )
    parser.add_argument(
        "--exclude-category",
        action="append",
        default=[],
        help=(
            "task category to exclude before sampling; repeat for multiple "
            "categories (currently supported by terminal-bench-2.1)"
        ),
    )
    parser.add_argument(
        "--task-id",
        action="append",
        default=[],
        help=(
            "exact task ID to select; repeat for multiple tasks "
            "(currently supported by terminal-bench-2.1)"
        ),
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_CONCURRENCY,
        help="maximum number of examples executed concurrently (default: %(default)s)",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=None,
        help=(
            "outer per-example timeout in seconds; defaults to the largest "
            "task.toml agent+verifier budget plus 300 seconds for sandbox "
            "datasets, and 60 seconds otherwise"
        ),
    )
    parser.add_argument(
        "--max-turns",
        type=int,
        default=None,
        help="override the benchmark's turn/step budget",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=None,
        help="override the benchmark's per-request token budget",
    )
    parser.add_argument(
        "--llm-timeout",
        type=float,
        default=None,
        help="override the benchmark's per-request LLM timeout",
    )
    parser.add_argument(
        "--run-deadline",
        type=float,
        default=None,
        help="override the benchmark's whole-agent deadline",
    )
    parser.add_argument(
        "--run-id",
        default=None,
        help="optional run id; omitted generates a unique timestamped id",
    )
    parser.add_argument("--domain", default=None, help="τ-bench-style 'retail' / 'airline' (for tau-bench / tau2 / tau3)")
    parser.add_argument("--model", default=None)
    parser.add_argument(
        "--model-profile",
        default=None,
        help="model profile id from task/models or an explicit YAML path",
    )
    parser.add_argument("--api-base", default=None)
    parser.add_argument("--api-key", default=None)
    parser.add_argument("--endpoint", default=None, help="A2E OTLP endpoint override")
    parser.add_argument("--project-name", default=None)
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s [%(levelname)s] %(message)s")

    if args.list:
        print(json.dumps(list_registries(), indent=2, ensure_ascii=False))
        return 0
    if not args.dataset:
        parser.error("--dataset is required (or pass --list)")
    if args.dataset == "gdpval":
        parser.error("dataset 'gdpval' was removed; use --dataset gdpval-aa (HF openai/gdpval)")
    if args.dataset not in DATASETS:
        parser.error(f"unknown dataset: {args.dataset}. Available: {sorted(DATASETS)}")
    if args.agent not in AGENTS:
        parser.error(f"unknown agent: {args.agent}. Available: {sorted(AGENTS)}")
    sample_size = None
    if args.n != "all":
        try:
            sample_size = int(args.n)
        except ValueError:
            parser.error("--n must be a positive integer or all")
        if sample_size <= 0:
            parser.error("--n must be a positive integer or all")
    if args.concurrency <= 0:
        parser.error("--concurrency must be a positive integer")
    if args.timeout is not None and args.timeout <= 0:
        parser.error("--timeout must be a positive integer")

    # Resolve the unified profile before constructing any framework SDK. Legacy
    # flags remain authoritative and are folded into the runtime-only model.
    model_runtime = None
    runtime_model = None
    if args.model_profile:
        from ageneval.model.gateway import ModelRuntime, load_model_profile, resolve_model

        profile_path = Path(args.model_profile)
        if not profile_path.is_absolute() and not profile_path.exists():
            profile_path = Path(__file__).resolve().parents[1] / "models" / f"{args.model_profile}.yaml"
        profile = load_model_profile(profile_path)
        profile_env = dict(os.environ)
        if args.api_base and profile.connection.base_url_env:
            profile_env[profile.connection.base_url_env] = args.api_base
        if args.api_key:
            profile_env[profile.connection.api_key_env] = args.api_key
        resolved = resolve_model(profile, profile_env)
        if args.model:
            resolved = resolved.model_copy(
                update={"profile": resolved.profile.model_copy(update={"model": args.model})}
            )
        model_runtime = ModelRuntime(resolved)
        runtime_model = model_runtime.start()
        atexit.register(model_runtime.close)
        args.model = args.model or runtime_model.profile.model
        args.api_base = runtime_model.base_url
        args.api_key = runtime_model.api_key.get_secret_value()

    # 1. Load the full candidate split, then select this run's exact sample.
    # Passing n=None avoids every loader's legacy first-N truncation. Campaigns
    # pin sandbox tasks explicitly through benchmark.sample.task_ids.
    ds_entry = DATASETS[args.dataset]
    grader_spec = grader_for_dataset(args.dataset)
    try:
        settings = resolve_run_settings(
            ds_entry,
            max_turns=args.max_turns,
            max_tokens=args.max_tokens,
            llm_timeout=args.llm_timeout,
            run_deadline=args.run_deadline,
        )
    except ValueError as exc:
        parser.error(str(exc))
    settings["grader"] = grader_spec.id
    run_budget = {
        key: settings[key] for key in ("max_turns", "max_tokens", "llm_timeout", "run_deadline")
    }
    apply_run_settings(run_budget)
    print(format_run_settings(settings, dataset=args.dataset))
    load_kwargs: dict[str, Any] = {"n": None}
    bind_kwargs: dict[str, Any] = {}
    if args.dataset in ("tau-bench", "tau2", "tau3", "tau3bench", "tau3-bench"):
        # Live tools exist for retail/airline only. Default retail so a
        # telecom-heavy vendor dump is never paired with the retail wiki.
        domain = args.domain or "retail"
        load_kwargs["domain"] = domain
        bind_kwargs["domain"] = domain
    # Sandbox loaders reorder toward locally-cached docker images when ``n`` is
    # set. Passing n=None then randomly sampling (as we do for HF QA) would
    # pick an uncached image and docker pull through a dead proxy.
    if ds_entry.get("kind") == "sandbox":
        load_kwargs["n"] = sample_size
    if args.exclude_category:
        if args.dataset != "terminal-bench-2.1":
            parser.error("--exclude-category is currently supported only by terminal-bench-2.1")
        load_kwargs["exclude_categories"] = args.exclude_category
    if args.task_id:
        if args.dataset != "terminal-bench-2.1":
            parser.error("--task-id is currently supported only by terminal-bench-2.1")
        load_kwargs["task_ids"] = args.task_id
    web_snapshot = json.loads(os.environ.get("A2E_WEB_SNAPSHOT", "{}"))
    replay_file = os.environ.get("A2E_REPLAY_FILE")
    if replay_file:
        from ageneval.task.runners.run_context import SampleSelection

        scope = json.loads(Path(replay_file).read_text(encoding="utf-8"))
        selection = SampleSelection(
            "replay", None, sample_size, len(scope["tasks"]), len(scope["tasks"]),
            tuple(scope["tasks"]),
        )
    else:
        dataset = ds_entry["load"](**load_kwargs)
        dataset, selection = sample_dataset(
            dataset,
            n=sample_size,
            seed=args.sample_seed,
        )
    binding = ds_entry["bind"](**bind_kwargs)

    # 2. Build the agent. Importing an SDK here is safe; instrumentation is
    # installed before the first framework call below.
    agent_entry = AGENTS[args.agent]
    if not agent_entry["supports_any_binding"] and args.dataset not in ("tau-bench",):
        print(
            f"⚠ agent '{args.agent}' is currently only τ-bench-compatible; "
            "results may be degraded.",
            file=sys.stderr,
        )
    agent_kwargs: dict[str, Any] = {"binding": binding}
    if args.model:
        agent_kwargs["model"] = args.model
    if args.api_base:
        agent_kwargs["api_base"] = args.api_base
    if args.api_key:
        agent_kwargs["api_key"] = args.api_key
    # Sandbox datasets (SWE-bench) need many turns; apply dataset-recommended
    # overrides (each builder ignores kwargs it doesn't accept).
    for _k, _v in (ds_entry.get("agent_overrides") or {}).items():
        agent_kwargs.setdefault(_k, _v)
    agent_kwargs.update(agent_turn_limits(run_budget))
    agent = agent_entry["build"](**agent_kwargs)

    # 3. Give this invocation its own dataset, experiment, and trace project.
    agent_metadata = build_experiment_metadata(
        agent_name=args.agent, agent=agent, sdk=framework_for_agent(args.agent)
    )
    actual_model = agent_metadata["model"]
    if not isinstance(actual_model, str) or not actual_model.strip():
        raise ValueError("Agent did not resolve a model name")
    if runtime_model is not None and actual_model != runtime_model.profile.model:
        raise ValueError("Agent model does not match the resolved model profile")
    if runtime_model is None:
        from ageneval.model.gateway import ModelProfile, ResolvedModel

        inherited_key = (
            args.api_key
            or os.environ.get("OPENAI_API_KEY")
            or os.environ.get("ANTHROPIC_API_KEY")
            or os.environ.get("GOOGLE_API_KEY")
            or os.environ.get("GEMINI_API_KEY")
            or "inherited-by-agent-builder"
        )
        runtime_model = ResolvedModel(
            profile=ModelProfile.model_validate(
                {
                    "id": f"legacy-{args.agent}",
                    "provider": "legacy",
                    "model": actual_model,
                    "upstream_protocol": "openai_chat_completions",
                    "connection": {"api_key_env": "A2E_TRIAL_MODEL_API_KEY"},
                    "concurrency": {
                        "group": f"legacy-{args.agent}",
                        "max_sessions": args.concurrency,
                    },
                }
            ),
            base_url=args.api_base,
            api_key=inherited_key,
        )
    identity = build_run_identity(
        dataset_name=args.dataset if replay_file else dataset.name,
        dataset_key=args.dataset,
        agent_name=args.agent,
        model=actual_model,
        run_id=args.run_id,
    )
    project_name = args.project_name or identity.project_name
    provider = setup_instrumentation(
        project_name=project_name,
        endpoint=args.endpoint,
        framework=agent_metadata["sdk"],
    )

    # 4. Upload dataset to A2E
    from a2e.client import AsyncClient, Client
    from experiment_result import finish_experiment, record_creation, redact_credentials

    client = Client()
    if replay_file:
        from experiment_result import replay_selection

        pinned = client.datasets.get_dataset(
            dataset=scope["dataset_id"], version_id=scope["version_id"],
        )
        a2e_dataset = replay_selection(pinned, scope, web_snapshot)
        examples = a2e_dataset.examples
    else:
        examples = _build_examples(dataset.tasks)
        ds_name = identity.dataset_name
        a2e_dataset = client.datasets.create_dataset(
            name=ds_name,
            examples=examples,
            dataset_description=(
                f"A2E {dataset.name} run {identity.run_id} "
                f"({len(examples)} of {selection.available_n} examples)"
            ),
        )
        print(f"✓ uploaded isolated dataset '{ds_name}'")
    print(
        f"  sampling: {selection.strategy}; seed={selection.seed}; "
        f"task_ids={list(selection.task_ids)}"
    )

    # 5. The isolated trial runs the benchmark-owned grader. This adapter only
    # forwards its embedded GradeReport to the existing platform annotation API.
    platform_graders = {grader_spec.id: platform_evaluator(grader_spec)}

    # 6. Run experiment

    # Sandbox datasets (SWE-bench) run real docker containers. The per-task
    # lifecycle removes its own container, but a hard-killed run can leak one.
    # Sweep orphans before (clean slate, even if the previous run was killed)
    # and after (clean up once when done) — gated by A2E_SANDBOX_CLEANUP.
    sweep = None
    if ds_entry.get("kind") == "sandbox" and os.environ.get("A2E_SANDBOX_CLEANUP", "1") != "0":
        from ageneval.task.sandbox import sweep_sandbox_containers as sweep
        _pre = sweep(
            campaign_id=identity.run_id,
            include_image_orphans=False,
        )
        if _pre:
            print(f"🧹 pre-run sweep removed {len(_pre)} leftover sandbox container(s)")

    print(
        f"▶ run {identity.run_id}: {args.dataset} x {args.agent} x "
        f"{actual_model} x [{grader_spec.id}] over {len(examples)} examples"
    )
    is_sandbox = ds_entry.get("kind") == "sandbox"
    outer_timeout = (
        args.timeout
        if args.timeout is not None
        else (_sandbox_outer_timeout(dataset.tasks) if is_sandbox else DEFAULT_TASK_TIMEOUT)
    )
    print(
        f"  execution: concurrency={args.concurrency}; "
        f"outer_timeout={outer_timeout}s; retries={0 if is_sandbox else 3}"
    )
    legacy_run_root = (
        Path(os.environ.get("A2E_LEGACY_RUN_ROOT", ".a2e-legacy-runs"))
        / identity.run_id
    ).resolve()
    task_fn = _make_process_task_fn(
        dataset_name=args.dataset,
        harness=args.agent,
        bind_kwargs=bind_kwargs,
        resolved_model=runtime_model,
        run_budget=run_budget,
        pass_api_key=bool(args.api_key),
        project_name=project_name,
        endpoint=args.endpoint,
        timeout_seconds=outer_timeout,
        run_id=identity.run_id,
        run_root=legacy_run_root,
        grader_spec=grader_spec,
    )
    run_kwargs: dict[str, Any] = dict(
        dataset=a2e_dataset,
        task=task_fn,
        evaluators=platform_graders,
        experiment_name=identity.experiment_name,
        experiment_description=(
            f"A2E CLI run {identity.run_id}: {args.dataset} x "
            f"{args.agent} x {actual_model}"
        ),
        experiment_metadata=redact_credentials({
            **web_snapshot,
            **agent_metadata,
            "project_name": project_name,
            "concurrency": args.concurrency,
            **bind_kwargs,
            **({"task_ids": args.task_id} if args.task_id else {}),
            **({"exclude_categories": args.exclude_category} if args.exclude_category else {}),
            **selection.metadata(),
            **run_budget,
            "budget_sources": {**web_snapshot.get("budget_sources", {}), **settings["sources"]},
            "timeout_seconds": outer_timeout,
            "judge_timeout_seconds": _JUDGE_SECONDS,
            "judge_model": runtime_model.profile.model if grader_spec.factory is not None else None,
            "run_id": identity.run_id,
            "dataset": args.dataset,
            "primary_metric": grader_spec.id,
            "grading_version": grader_spec.version,
        }, runtime_model.api_key.get_secret_value()),
        # Leave time for grading, trial shutdown and the final run POST.
        timeout=outer_timeout + _JUDGE_SECONDS + _SHUTDOWN_SECONDS + _UPLOAD_SECONDS,
        on_experiment_created=lambda created: record_creation(args.result_file, created),
        # Replaying a stateful sandbox task can duplicate containers and API
        # calls. Inner layers already convert task failures into TaskTrace.
        retries=0 if is_sandbox else 3,
        print_summary=False,
    )

    async def run_batch() -> dict[str, Any]:
        async_client = AsyncClient()
        experiment = await async_client.experiments.run_experiment(
            **run_kwargs, concurrency=args.concurrency
        )
        await finish_experiment(async_client, experiment, args.result_file)
        return experiment

    try:
        ran = asyncio.run(run_batch())
    finally:
        if sweep is not None:
            _post = sweep(
                campaign_id=identity.run_id,
                include_image_orphans=False,
            )
            if _post:
                print(f"🧹 cleaned up {len(_post)} sandbox container(s) after run")
    print()
    print("experiment finished")
    print(f"  run_id: {identity.run_id}")
    if isinstance(ran, dict):
        experiment_id = ran.get("experiment_id", "")
        print(f"  experiment_id: {experiment_id}")
        print(f"  dataset_version_id: {ran.get('dataset_version_id', '')}")
        if experiment_id:
            print(f"  open {client.experiments.get_experiment_url(a2e_dataset.id, experiment_id)}")
    print(f"  benchmark grader: {grader_spec.id}")

    provider.force_flush(timeout_millis=8000)
    if model_runtime is not None:
        model_runtime.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
