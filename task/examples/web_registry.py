"""Inspect the runner registry and local inputs without calling a model or downloading data."""

from __future__ import annotations

import json
import os
import sys
from importlib.util import find_spec
from pathlib import Path
from typing import Any

from ageneval.task.runners import AGENTS, DATASETS, list_registries
from ageneval.task.runners.settings import (
    DEFAULT_CONCURRENCY,
    DEFAULT_TASK_TIMEOUT,
    resolve_run_settings,
)

# SDK module names differ from the runner IDs and instrumentation names.
SDK_MODULES = {
    "agno": ("agno", "openai"),
    "langgraph": ("langgraph", "langchain_openai", "openai"),
    "openai-agents": ("agents", "openai"),
    "claude-sdk": ("anthropic",),
    "autogen-agentchat": ("autogen_agentchat",),
    "llama-index": ("llama_index.core", "llama_index.llms.openai_like"),
    "smolagents": ("smolagents",),
    "google-adk": ("google.adk", "litellm", "google.genai"),
    "crewai": ("crewai",),
}


def installed(module: str) -> bool:
    try:
        return find_spec(module) is not None
    except (ImportError, ValueError):
        return False


def cached_rows(repo: str, config: str | None, split: str) -> int:
    home = Path(os.getenv("HF_HOME", Path.home() / ".cache" / "huggingface"))
    root = Path(os.getenv("HF_DATASETS_CACHE", home / "datasets")).expanduser()
    namespace, _, name = repo.rpartition("/")
    dataset = root / ((namespace + "___" if namespace else "") + name.lower())
    for info in (dataset / (config or "default")).glob("*/*/dataset_info.json"):
        try:
            meta = json.loads(info.read_text(encoding="utf-8"))
            rows = int(meta["splits"][split]["num_examples"])
            files = list(info.parent.glob(f"*-{split}*.arrow"))
            if not files or rows <= 0:
                continue
            # Read the Arrow record batches without materializing each row. A stale
            # manifest or a missing shard must not authorize a new run.
            from pyarrow import ipc

            count = 0
            for file in files:
                with file.open("rb") as stream, ipc.open_stream(stream) as reader:
                    count += sum(batch.num_rows for batch in reader)
            if rows == count:
                return rows
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return 0


def data_sources() -> dict[str, tuple[str, str | None, str]]:
    sources: dict[str, tuple[str, str | None, str]] = {
        "mmlu": ("cais/mmlu", "all", "test"),
        "gsm8k": ("openai/gsm8k", "main", "test"),
        "deepsearchqa": ("google/deepsearchqa", None, "eval"),
        "gdpval-aa": ("openai/gdpval", None, "train"),
        "humaneval": ("openai_humaneval", None, "test"),
    }
    if installed("ageneval.task.datasets.qa_suite.benchmarks"):
        from ageneval.task.datasets.qa_suite.benchmarks import BENCHMARKS

        sources.update({
            key: (cfg.hf_id, cfg.hf_config, cfg.split) for key, cfg in BENCHMARKS.items()
        })
    return sources


def inspect_registry() -> dict[str, Any]:
    registry = list_registries()
    for name, meta in registry["agent_meta"].items():
        entry = AGENTS[name]
        modules = (f"ageneval.task.agents.{name.replace('-', '_')}", *SDK_MODULES.get(name, ()))
        meta["missing"] = [module for module in modules if not installed(module)]
        meta["supports_any_binding"] = entry["supports_any_binding"]

    sources = data_sources()
    for name, meta in registry["dataset_meta"].items():
        entry = DATASETS[name]
        profile = entry["profile"]
        modules = [
            part.entrypoint.split(":")[0]
            for part in (profile.loader, profile.binding, profile.grader, profile.session, profile.setup)
            if part is not None
        ]
        if name in sources or name.startswith("swe-bench"):
            modules.extend(("datasets", "pyarrow"))
        meta["missing"] = [module for module in dict.fromkeys(modules) if not installed(module)]
        if missing := meta.pop("missing_grader_module", None):
            if missing not in meta["missing"]:
                meta["missing"].append(missing)
        meta["sandbox"] = profile.resources.docker or name == "humaneval"
        if name in sources:
            repo, config, split = sources[name]
            meta["source"] = " / ".join([repo, config or "default", split])
            if not meta["missing"]:
                meta["samples"] = cached_rows(repo, config, split)
        elif name in {"traject-bench", "tau-bench", "tau2", "tau3"} and not meta["missing"]:
            meta["source"] = "随包工具样本" if name == "traject-bench" else "默认零售领域"
            try:
                meta["samples"] = len(entry["load"](n=None).tasks)
            except ImportError as exc:
                meta["missing"].append(exc.name or name)
            except (OSError, ValueError):
                meta["samples"] = 0
    return registry


if __name__ == "__main__":
    registry = inspect_registry()
    if "--resolve" in sys.argv:
        selection = json.load(sys.stdin)
        name = selection.pop("dataset")
        if name in DATASETS:
            meta = registry["dataset_meta"][name]
            try:
                settings = resolve_run_settings(DATASETS[name], **selection)
            except ValueError as exc:
                meta["invalid_budget"] = str(exc).split()[0]
            else:
                settings.update(concurrency=DEFAULT_CONCURRENCY, timeout=DEFAULT_TASK_TIMEOUT)
                meta["settings"] = settings
    print(json.dumps(registry, ensure_ascii=False))
