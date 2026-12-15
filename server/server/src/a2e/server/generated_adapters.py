"""Server-configured AgentRunner factories for generated evaluations."""

import asyncio
import os
from typing import Annotated, Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError
from sqlalchemy import select

from a2e.db.models import AdapterSettings
from a2e.server.benchmark_process import RunnerError, installed_factories
from a2e.server.types import DbSessionFactory

AdapterId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$")]
EntryPoint = Annotated[
    str,
    StringConstraints(pattern=r"^[a-zA-Z_]\w*(\.[a-zA-Z_]\w*)*:[a-zA-Z_]\w*$", max_length=200),
]


class GeneratedAdapter(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    label: str = Field(min_length=1, max_length=120)
    entrypoint: EntryPoint
    accepts_model: bool = False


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


class AdapterEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    label: str = Field(min_length=1, max_length=120)
    enabled: bool


async def approved_adapters(
    db: DbSessionFactory,
) -> dict[str, tuple[GeneratedAdapter, bool, dict[str, Any]]]:
    try:
        adapters = generated_adapters()
    except ValueError as exc:
        raise HTTPException(503, detail=str(exc)) from None
    if not adapters:
        return {}

    try:
        installed, settings = await asyncio.to_thread(
            installed_factories, tuple(adapter.entrypoint for adapter in adapters.values())
        )
    except RunnerError as exc:
        raise HTTPException(503, detail=str(exc)) from None
    async with db() as session:
        rows = {row.id: row for row in await session.scalars(select(AdapterSettings))}
    approved = {}
    for index, (key, adapter) in enumerate(adapters.items()):
        if index not in installed:
            continue
        row = rows.get(key)
        if row:
            adapter.label = row.label
        approved[key] = (adapter, row.enabled if row else True, settings)
    return approved
