from __future__ import annotations

import re
from secrets import token_hex

from fastapi import HTTPException
from strawberry.relay import GlobalID

from a2e.server.api.types.node import from_global_id_with_expected_type

EXPERIMENT_PROJECT_NAME_PATTERN = re.compile(r"^Experiment-[0-9a-f]{24}$")


def generate_experiment_project_name() -> str:
    return f"Experiment-{token_hex(12)}"


def is_experiment_project_name(name: str) -> bool:
    return bool(EXPERIMENT_PROJECT_NAME_PATTERN.match(name))


def experiment_key(value: str) -> int:
    try:
        return from_global_id_with_expected_type(GlobalID.from_id(value), "Experiment")
    except ValueError as exc:
        raise HTTPException(422, "实验编号无效。") from exc
