"""
REST API endpoints for managing secrets (encrypted LLM provider credentials).

Secrets store encrypted API keys (e.g., OPENAI_API_KEY, ANTHROPIC_API_KEY) in the A2E
database. This module exposes a single PUT endpoint for batch upsert/delete operations.

Encryption/decryption is handled by Fernet (AES-128-CBC + HMAC-SHA256) derived from
the A2E_SECRET environment variable. Secret values are never returned in responses.
"""

from fastapi import APIRouter, Depends, Request
from pydantic import Field, field_validator

from a2e.server.api.helpers.secrets import (
    apply_secret_changes,
    normalize_secret_key,
    normalize_secret_value,
)
from a2e.server.api.routers.v1.models import V1RoutesBaseModel
from a2e.server.api.routers.v1.utils import ResponseBody, add_errors_to_responses
from a2e.server.authorization import is_not_locked, require_admin
from a2e.server.bearer_auth import A2EUser

router = APIRouter(tags=["secrets"])


class SecretKeyValue(V1RoutesBaseModel):
    """A single secret entry specifying a key and a required nullable value."""

    key: str
    value: str | None = Field(
        description=(
            "Provide a string to create or update the secret, or explicit null to delete it. "
            "This field is required; omitting it returns 422."
        )
    )

    @field_validator("key")
    @classmethod
    def validate_key(cls, v: str) -> str:
        """Keys must match ``[A-Za-z_][A-Za-z0-9_]*`` after trimming."""
        return normalize_secret_key(v)

    @field_validator("value")
    @classmethod
    def validate_value(cls, v: str | None) -> str | None:
        """Values, when non-null, must be non-empty strings (after trimming)."""
        return normalize_secret_value(v)


class UpsertOrDeleteSecretsRequest(V1RoutesBaseModel):
    """Request body for the PUT /secrets endpoint."""

    secrets: list[SecretKeyValue]

    @field_validator("secrets")
    @classmethod
    def validate_secrets(cls, v: list[SecretKeyValue]) -> list[SecretKeyValue]:
        """At least one secret entry is required."""
        if not v:
            raise ValueError("At least one secret is required")
        return v


class UpsertOrDeleteSecretsResult(V1RoutesBaseModel):
    """Result payload listing which keys were upserted and which were deleted."""

    upserted_keys: list[str]
    deleted_keys: list[str]


@router.put(
    "/secrets",
    operation_id="upsertOrDeleteSecrets",
    response_model=ResponseBody[UpsertOrDeleteSecretsResult],
    response_model_by_alias=True,
    response_model_exclude_unset=True,
    response_model_exclude_defaults=True,
    dependencies=[Depends(require_admin), Depends(is_not_locked)],
    responses=add_errors_to_responses([422, 507]),
    summary="Upsert or delete secrets",
    description=(
        "Atomically upsert or delete a batch of secrets. "
        "Entries with a non-null `value` are created or updated; "
        "entries with `value: null` are deleted. "
        "The `value` field is required for every entry, and omitting it returns 422. "
        "When the same key appears more than once, the last occurrence wins. "
        "Deleting a non-existent key succeeds silently. "
        "Secret values are never returned in the response."
    ),
)
async def upsert_or_delete_secrets(
    request: Request,
    body: UpsertOrDeleteSecretsRequest,
) -> ResponseBody[UpsertOrDeleteSecretsResult]:
    """
    Upsert or delete secrets in a single atomic operation.

    Args:
        request: The incoming HTTP request (used to access app state).
        body: The request payload containing secrets to upsert or delete.

    Returns:
        A response body containing lists of upserted and deleted keys.
    """
    user_id: int | None = None
    if request.app.state.authentication_enabled and isinstance(request.user, A2EUser):
        user_id = int(request.user.identity)

    upserted_keys, deleted_keys = await apply_secret_changes(
        request.app.state.db,
        [(entry.key, entry.value) for entry in body.secrets],
        encrypt=request.app.state.encrypt,
        user_id=user_id,
    )
    return ResponseBody(
        data=UpsertOrDeleteSecretsResult(
            upserted_keys=upserted_keys,
            deleted_keys=deleted_keys,
        )
    )
