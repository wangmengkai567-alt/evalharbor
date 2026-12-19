"""Validate and resolve saved OpenAI-compatible model profiles."""

import asyncio
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal, get_args
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException, Request
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SecretStr, field_validator
from sqlalchemy import select

from a2e.db.models import WebModelProfile
from a2e.server.encryption import EncryptionService
from a2e.server.types import DbSessionFactory

Purpose = Literal["generator", "judge"]
PROFILE_PURPOSES = get_args(Purpose)
Name = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f]+$")]
Decrypt = Callable[[bytes], bytes]

_LOOPBACK_ADDRESSES = {"127.0.0.1", "::1"}
_FORWARDING_HEADERS = {"forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"}


def can_access_model_profiles(request: Request) -> bool:
    if request.app.state.authentication_enabled:
        return True
    client = request.client
    origin = request.headers.get("origin")
    return (
        client is not None
        and client.host in _LOOPBACK_ADDRESSES
        and request.url.hostname in _LOOPBACK_ADDRESSES | {"localhost"}
        and _FORWARDING_HEADERS.isdisjoint(request.headers)
        and (origin is None or origin == f"{request.url.scheme}://{request.url.netloc}")
    )


def profile_decrypt(request: Request) -> Decrypt | None:
    if not can_access_model_profiles(request):
        return None
    encryption: EncryptionService | None = request.app.state.model_profile_encryption
    return encryption.decrypt if encryption is not None else None


def _validate_api_key(secret: SecretStr) -> SecretStr:
    value = secret.get_secret_value().strip()
    if not value or any(not "!" <= char <= "~" for char in value):
        raise ValueError("请输入有效的 API Key。")
    return SecretStr(value)


ApiKey = Annotated[SecretStr, Field(max_length=4096), AfterValidator(_validate_api_key)]


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    name: Name
    purpose: Purpose
    model: Name
    base_url: str = Field(min_length=1, max_length=1024)
    enabled: bool = True

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        try:
            url = urlsplit(value)
            if (
                url.scheme in {"https", "http"}
                and url.hostname
                and url.username is None
                and (url.port is None or url.port > 0)
                and not any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in value)
                and not any(char in value for char in "?#\\")
            ):
                return value.rstrip("/")
        except ValueError:
            pass
        raise ValueError("请输入有效的 HTTP 或 HTTPS Base URL。")

    def fields_for_save(self) -> dict[str, Any]:
        return self.model_dump(exclude={"api_key", "version"})


class ProfileCreate(ProfileInput):
    api_key: ApiKey


class ProfileEdit(ProfileInput):
    version: int = Field(gt=0)
    api_key: ApiKey | None = None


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


def _read_api_key(row: WebModelProfile, decrypt: Decrypt | None) -> str | None:
    if decrypt is None or row.encrypted_api_key is None:
        return None
    try:
        return decrypt(row.encrypted_api_key).decode("utf-8")
    except ValueError:
        return None


def profile_view(
    row: WebModelProfile, admin: bool, *, decrypt: Decrypt | None,
) -> dict[str, Any]:
    return {
        **snapshot(row),
        "enabled": row.enabled,
        "configured": bool(_read_api_key(row, decrypt)),
        **({"base_url": row.base_url} if admin else {}),
    }


@dataclass(frozen=True)
class ResolvedProfile:
    profile: WebModelProfile
    key: str = field(repr=False)

    def judge_environment(self) -> dict[str, str]:
        return {
            "A2E_DATASET_JUDGE_MODEL": self.profile.model,
            "A2E_JUDGE_API_BASE": self.profile.base_url,
            "A2E_JUDGE_API_KEY": self.key,
        }


async def resolve_profile(
    db: DbSessionFactory, choice: ProfileChoice | None, purpose: Purpose, *,
    decrypt: Decrypt | None,
) -> ResolvedProfile | None:
    if choice is not None and decrypt is None:
        raise HTTPException(503, "受管模型不可用。请配置 A2E_SECRET，并从本机直连或使用身份验证。")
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
        return resolve_connection(row, decrypt)


def resolve_connection(row: WebModelProfile, decrypt: Decrypt | None) -> ResolvedProfile:
    if row.encrypted_api_key is None:
        raise HTTPException(422, "请为此模型配置填写 API Key。")
    if not (key := _read_api_key(row, decrypt)):
        raise HTTPException(422, "无法读取已保存的 API Key，请重新填写。")
    return ResolvedProfile(row, key)


def _probe_body(row: WebModelProfile) -> dict[str, Any]:
    body: dict[str, Any] = {"model": row.model, "max_tokens": 64}
    if row.purpose == "generator":
        prompt = 'Reply with the JSON object {"ok": true}.'
        body["response_format"] = {"type": "json_object"}
    else:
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
        else:
            valid = isinstance(json.loads(message["content"]), dict)
        return "ok" if valid else "capability_mismatch"
    except (httpx.TimeoutException, TimeoutError):
        return "timeout"
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError):
        return "unreachable"
    except (KeyError, IndexError, ValueError, TypeError):
        return "capability_mismatch"
