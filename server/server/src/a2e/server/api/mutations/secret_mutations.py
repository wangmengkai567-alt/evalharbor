"""
GraphQL mutations for managing secrets (e.g., API keys, credentials).

Secrets are stored encrypted in the database and can be used to configure
provider integrations (e.g., OpenAI API keys). This module provides a single
unified mutation for upserting and deleting secrets in a single request.

Key features:
- Upsert semantics: Create new secrets or update existing ones by key
- Delete by setting value to None
- Batch operations: Multiple secrets can be processed in a single request
- Deduplication: When duplicate keys appear in the same request, the last value wins
- Encryption: Values are encrypted before storage using the configured encryption service
"""

import strawberry
from starlette.requests import Request
from strawberry import Info, field
from strawberry.relay import GlobalID

from a2e.server.api.auth import IsAdminIfAuthEnabled, IsLocked, IsNotReadOnly, IsNotViewer
from a2e.server.api.context import Context
from a2e.server.api.exceptions import BadRequest
from a2e.server.api.helpers.secrets import (
    apply_secret_changes,
    normalize_secret_key,
    normalize_secret_value,
)
from a2e.server.api.queries import Query
from a2e.server.api.types.Secret import Secret
from a2e.server.bearer_auth import A2EUser


@strawberry.input
class SecretKeyValueInput:
    """
    Input type for a single secret key-value pair.

    Attributes:
        key: The unique identifier for the secret. Must match env-var style naming
             after trimming.
        value: The secret value. If None, the secret with this key will be deleted.
               If provided, must be non-empty after trimming.

    Example:
        # Create or update a secret
        {"key": "OPENAI_API_KEY", "value": "sk-..."}

        # Delete a secret
        {"key": "OPENAI_API_KEY", "value": null}
    """

    key: str
    value: str | None = field(
        description="The value of the secret. If null, the secret will be deleted."
    )

    def __post_init__(self) -> None:
        """Validate and normalize the key and value fields."""
        try:
            self.key = normalize_secret_key(self.key)
            self.value = normalize_secret_value(self.value)
        except ValueError as exc:
            raise BadRequest(str(exc)) from exc


@strawberry.input
class UpsertOrDeleteSecretsMutationInput:
    """
    Input type for the upsertOrDeleteSecrets mutation.

    Attributes:
        secrets: A list of secret key-value pairs to upsert or delete.
                 Must contain at least one secret.

    Note:
        When the same key appears multiple times in the list, the last occurrence
        determines the final action (upsert with that value, or delete if value is null).
    """

    secrets: list[SecretKeyValueInput] = field(
        description="A list of secret key-value pairs to upsert or delete. "
        "Must contain at least one secret. When the same key appears multiple times in the list, "
        "the last occurrence determines the final action (upsert with that value, "
        "or delete if value is null)."
    )

    def __post_init__(self) -> None:
        """Validate that at least one secret is provided."""
        if not self.secrets:
            raise BadRequest("At least one secret is required")


@strawberry.type
class UpsertOrDeleteSecretsMutationPayload:
    """
    Payload returned by the upsertOrDeleteSecrets mutation.

    Attributes:
        upserted_secrets: List of secrets that were created or updated.
        deleted_ids: List of GlobalIDs for secrets that were deleted.
        query: The root query object for chaining additional queries.
    """

    upserted_secrets: list[Secret] = field(
        description="List of secrets that were created or updated."
    )
    deleted_ids: list[GlobalID] = field(
        description="List of GlobalIDs for secrets that were deleted."
    )
    query: Query


@strawberry.type
class SecretMutationMixin:
    """Mixin class providing secret management mutations."""

    @strawberry.mutation(
        permission_classes=[IsNotReadOnly, IsNotViewer, IsAdminIfAuthEnabled, IsLocked]
    )  # type: ignore
    async def upsert_or_delete_secrets(
        self,
        info: Info[Context, None],
        input: UpsertOrDeleteSecretsMutationInput,
    ) -> UpsertOrDeleteSecretsMutationPayload:
        """
        Create, update, or delete secrets in a single atomic operation.

        This mutation processes a list of secret key-value pairs and performs:
        - Upsert (create or update) for secrets with non-null values
        - Hard delete for secrets with null values

        Args:
            info: GraphQL resolver info containing the request context.
            input: The mutation input containing the list of secrets to process.

        Returns:
            A payload containing:
            - upserted_secrets: Secrets that were created or updated
            - deleted_ids: GlobalIDs of secrets that were deleted
            - query: Root query object for chaining

        Note:
            - Duplicate keys are deduplicated by taking the last occurrence in the input list.
            - Deletions are idempotent (deleting a non-existent key succeeds silently).
            - Values are encrypted before storage.

        Permissions:
            - Requires write access (not read-only mode)
            - Requires non-viewer role
            - Requires admin role if authentication is enabled
            - Respects lock status
        """
        assert isinstance(request := info.context.request, Request)
        user_id: int | None = None
        if "user" in request.scope and isinstance((user := info.context.user), A2EUser):
            user_id = int(user.identity)

        upserted_keys, deleted_keys = await apply_secret_changes(
            info.context.db,
            [(entry.key, entry.value) for entry in input.secrets],
            encrypt=info.context.encrypt,
            user_id=user_id,
        )
        deleted_ids = [GlobalID(type_name=Secret.__name__, node_id=key) for key in deleted_keys]
        upserted_secrets = [Secret(id=key) for key in upserted_keys]
        return UpsertOrDeleteSecretsMutationPayload(
            upserted_secrets=upserted_secrets,
            deleted_ids=deleted_ids,
            query=Query(),
        )
