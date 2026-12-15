"""Inspect deployment-approved AgentRunner factories in the task environment."""

import inspect
import sys
from collections.abc import Callable
from importlib import import_module
from typing import Any


def load_factory(entrypoint: str) -> Callable[[], Any]:
    module, _, name = entrypoint.partition(":")
    if not module or not name:
        raise ValueError("--agent must be a local Python module:factory")
    factory = getattr(import_module(module), name)
    if not callable(factory):
        raise ValueError("--agent factory must be callable")
    inspect.signature(factory).bind()
    return factory


if __name__ == "__main__":
    for index, entry in enumerate(sys.argv[1:]):
        try:
            load_factory(entry)
        except Exception:
            continue
        print("available", index)
