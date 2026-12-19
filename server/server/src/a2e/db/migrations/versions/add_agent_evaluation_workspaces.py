"""Persist agent interfaces, generation instructions, and the assigned test version."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.sql import TableClause

revision = "a2e_agent_workspaces"
down_revision = "a2e_agent_adapter_credentials"
branch_labels = None
depends_on = None


def _adapters() -> TableClause:
    return sa.table(
        "adapter_settings",
        sa.column("id", sa.String),
        sa.column("knowledge_base_ids", sa.JSON),
        sa.column("connection", sa.JSON),
    )


def upgrade() -> None:
    with op.batch_alter_table("adapter_settings") as batch:
        batch.add_column(sa.Column("connection", sa.JSON))
        batch.add_column(sa.Column("project", sa.JSON))
        batch.add_column(sa.Column("dataset_version_id", sa.Integer))
        batch.create_foreign_key(
            "fk_adapter_settings_dataset_version_id",
            "dataset_versions", ["dataset_version_id"], ["id"], ondelete="SET NULL",
        )
    connection, adapters = op.get_bind(), _adapters()
    for key, ids in connection.execute(
        sa.select(adapters.c.id, adapters.c.knowledge_base_ids)
    ).all():
        if ids:
            connection.execute(adapters.update().where(adapters.c.id == key).values(
                connection={"kind": "knowledge_base", "knowledge_base_ids": ids},
            ))
    with op.batch_alter_table("adapter_settings") as batch:
        batch.drop_column("knowledge_base_ids")


def downgrade() -> None:
    with op.batch_alter_table("adapter_settings") as batch:
        batch.add_column(sa.Column("knowledge_base_ids", sa.JSON))
    connection, adapters = op.get_bind(), _adapters()
    for key, settings in connection.execute(sa.select(adapters.c.id, adapters.c.connection)).all():
        if settings and settings["kind"] == "knowledge_base":
            connection.execute(adapters.update().where(adapters.c.id == key).values(
                knowledge_base_ids=settings["knowledge_base_ids"],
            ))
    with op.batch_alter_table("adapter_settings") as batch:
        batch.drop_constraint("fk_adapter_settings_dataset_version_id", type_="foreignkey")
        batch.drop_column("dataset_version_id")
        batch.drop_column("project")
        batch.drop_column("connection")
