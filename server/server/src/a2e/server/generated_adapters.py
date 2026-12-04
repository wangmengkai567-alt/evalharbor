"""Server-configured AgentRunner factories for generated evaluations."""

import os
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError

AdapterId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$")]
EntryPoint = Annotated[
    str,
    StringConstraints(pattern=r"^[a-zA-Z_]\w*(\.[a-zA-Z_]\w*)*:[a-zA-Z_]\w*$", max_length=200),
]


class GeneratedAdapter(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    label: str = Field(min_length=1, max_length=120)
    entrypoint: EntryPoint


_adapter_registry = TypeAdapter(dict[AdapterId, GeneratedAdapter])


def generated_adapters() -> dict[str, GeneratedAdapter]:
    configured = os.getenv("A2E_GENERATED_DATASET_ADAPTERS", "").strip()
    if not configured:
        return {}
    try:
        return _adapter_registry.validate_json(configured)
    except ValidationError as exc:
        raise ValueError(
            "A2E_GENERATED_DATASET_ADAPTERS 必须为包含 label、entrypoint 的 JSON 对象。"
        ) from exc
