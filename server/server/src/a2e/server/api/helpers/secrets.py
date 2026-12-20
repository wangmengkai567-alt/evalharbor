import re
from collections.abc import Callable, Sequence

from sqlalchemy import delete

from a2e.db import models
from a2e.db.insertion.helpers import OnConflict, insert_on_conflict
from a2e.server.types import DbSessionFactory

SECRET_KEY_VALIDATION_ERROR = (
    "Key must start with a letter or underscore and contain only letters, digits, and underscores"
)

_SECRET_KEY_PATTERN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def normalize_secret_key(key: str) -> str:
    """Normalize and validate a secret key shared by GraphQL and REST."""
    key = key.strip()
    if not key:
        raise ValueError("Key cannot be empty")
    if not _SECRET_KEY_PATTERN.fullmatch(key):
        raise ValueError(SECRET_KEY_VALIDATION_ERROR)
    return key


def normalize_secret_value(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value:
        raise ValueError("Value cannot be empty")
    return value


async def apply_secret_changes(
    db: DbSessionFactory,
    entries: Sequence[tuple[str, str | None]],
    *,
    encrypt: Callable[[bytes], bytes],
    user_id: int | None,
) -> tuple[list[str], list[str]]:
    """Save encrypted values and resolve repeated keys in one transaction."""
    upserts: dict[str, bytes] = {}
    deleted: list[str] = []
    seen: set[str] = set()
    for key, value in reversed(entries):
        if key in seen:
            continue
        seen.add(key)
        if value is None:
            deleted.append(key)
        else:
            upserts[key] = encrypt(value.encode("utf-8"))

    async with db() as session:
        if deleted:
            await session.execute(delete(models.Secret).where(models.Secret.key.in_(deleted)))
        if upserts:
            await session.execute(
                insert_on_conflict(
                    *[
                        {"key": key, "value": value, "user_id": user_id}
                        for key, value in upserts.items()
                    ],
                    dialect=db.dialect,
                    table=models.Secret,
                    unique_by=("key",),
                    constraint_name="pk_secrets",
                    on_conflict=OnConflict.DO_UPDATE,
                )
            )

    return list(upserts), deleted
