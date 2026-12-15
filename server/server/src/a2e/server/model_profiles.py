"""Resolve approved model connections without storing or serializing credentials."""

import asyncio
import json
import os
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError
from sqlalchemy import select

from a2e.db.models import WebModelProfile
from a2e.server.types import DbSessionFactory

Purpose = Literal["target", "generator", "judge"]
Name = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f]+$")]
Variable = Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")]


class Connection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    api_key_env: Variable
    base_url_env: Variable

    @property
    def endpoint(self) -> str:
        value = os.getenv(self.base_url_env, "").strip().rstrip("/")
        try:
            url = urlsplit(value)
            if (
                url.scheme in {"https", "http"} and url.hostname and url.username is None
                and not url.query and not url.fragment and "\\" not in value
                and not any(char.isspace() for char in value)
                and (url.port is None or url.port > 0)
            ):
                return value
        except ValueError:
            pass
        return ""

    def key(self) -> str:
        return os.getenv(self.api_key_env, "").strip()


_connections = TypeAdapter(dict[Name, Connection])


def connections() -> dict[str, Connection]:
    raw = os.getenv("A2E_MODEL_CREDENTIALS", "").strip()
    if not raw:
        return {"default": Connection(api_key_env="OPENAI_API_KEY", base_url_env="OPENAI_API_BASE")}
    try:
        return _connections.validate_json(raw)
    except ValidationError:
        raise HTTPException(503, "服务端 A2E_MODEL_CREDENTIALS 配置无效。") from None


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    name: Name
    purpose: Purpose
    provider: Name
    model: Name
    base_url: str = Field(max_length=1024)
    credential_ref: Name
    enabled: bool = True

    def validated(self) -> dict[str, Any]:
        connection = connections().get(self.credential_ref)
        if not connection or not connection.endpoint or self.base_url != connection.endpoint:
            raise HTTPException(422, "服务地址与预置凭据不匹配，请刷新后重新选择。")
        if self.enabled and not connection.key():
            raise HTTPException(422, "凭据尚未配置，暂时无法启用。")
        return self.model_dump(exclude={"version"})


class ProfileEdit(ProfileInput):
    version: int = Field(gt=0)


class ProfileStatus(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: int = Field(gt=0)
    enabled: bool


class ProfileChoice(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(pattern="^[0-9a-f]{32}$")
    version: int = Field(gt=0)


def snapshot(row: WebModelProfile) -> dict[str, Any]:
    return {
        "id": row.id, "version": row.version, "name": row.name,
        "purpose": row.purpose, "provider": row.provider, "model": row.model,
    }


def profile_view(row: WebModelProfile, admin: bool) -> dict[str, Any]:
    connection = connections().get(row.credential_ref)
    return {
        **snapshot(row),
        "enabled": row.enabled,
        "configured": bool(connection and connection.endpoint == row.base_url and connection.key()),
        **({"base_url": row.base_url, "credential_ref": row.credential_ref} if admin else {}),
    }


@dataclass(frozen=True)
class ResolvedProfile:
    profile: WebModelProfile
    key: str = field(repr=False)

    def environment(self) -> dict[str, str]:
        row = self.profile
        if row.purpose == "judge":
            return {
                "A2E_DATASET_JUDGE_MODEL": row.model,
                "A2E_JUDGE_API_BASE": row.base_url, "A2E_JUDGE_API_KEY": self.key,
            }
        return {"A2E_MODEL": row.model, "OPENAI_API_BASE": row.base_url, "OPENAI_API_KEY": self.key}


async def resolve_profile(
    db: DbSessionFactory, choice: ProfileChoice | None, purpose: Purpose,
) -> ResolvedProfile | None:
    async with db() as session:
        if choice is None:
            # Existing environment-only API deployments have no managed rows for this role.
            if await session.scalar(
                select(WebModelProfile.id).where(WebModelProfile.purpose == purpose).limit(1)
            ):
                raise HTTPException(422, "请为该用途选择有效的模型配置。")
            return None
        row = await session.get(WebModelProfile, choice.id)
        if not row or not row.enabled or row.purpose != purpose or row.version != choice.version:
            raise HTTPException(409, "模型配置已停用、变更或用途不符，请重新选择。")
        return resolve_connection(row)


def resolve_connection(row: WebModelProfile) -> ResolvedProfile:
    connection = connections().get(row.credential_ref)
    if not connection or connection.endpoint != row.base_url or not (key := connection.key()):
        raise HTTPException(422, "服务地址已变更或凭据尚未配置，请联系管理员。")
    return ResolvedProfile(row, key)


def _probe_body(row: WebModelProfile) -> dict[str, Any]:
    body: dict[str, Any] = {"model": row.model, "max_tokens": 64}
    prompt = "Reply with OK."
    if row.purpose == "generator":
        prompt = 'Reply with the JSON object {"ok": true}.'
        body["response_format"] = {"type": "json_object"}
    if row.purpose == "judge":
        prompt = "Call the pass_check function."
        function = {"name": "pass_check", "parameters": {"type": "object", "properties": {}}}
        body["tools"] = [{"type": "function", "function": function}]
        body["tool_choice"] = {"type": "function", "function": {"name": "pass_check"}}
    body["messages"] = [{"role": "user", "content": prompt}]
    return body


async def check_connection(resolved: ResolvedProfile) -> str:
    row = resolved.profile
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            response = await asyncio.wait_for(
                client.post(
                    f"{row.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {resolved.key}"},
                    json=_probe_body(row),
                ),
                timeout=15,
            )
        if response.status_code in (401, 403):
            return "authentication_failed"
        if response.status_code == 429:
            return "rate_limited"
        if response.status_code in (400, 422):
            return "capability_mismatch"
        if response.status_code != 200:
            return "unreachable"
        message = response.json()["choices"][0]["message"]
        if row.purpose == "judge":
            function = message["tool_calls"][0]["function"]
            valid = function["name"] == "pass_check" and isinstance(
                json.loads(function["arguments"]), dict
            )
        elif row.purpose == "generator":
            valid = isinstance(json.loads(message["content"]), dict)
        else:
            valid = isinstance(message["content"], str) and bool(message["content"].strip())
        return "ok" if valid else "capability_mismatch"
    except (httpx.TimeoutException, TimeoutError):
        return "timeout"
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError):
        return "unreachable"
    except (KeyError, IndexError, ValueError, TypeError):
        return "capability_mismatch"
