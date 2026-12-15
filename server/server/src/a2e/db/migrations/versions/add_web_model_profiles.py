"""Manage Web model profiles and approved adapter labels."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_web_model_profiles"
down_revision = "a2e_benchmark_outcomes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "web_model_profiles",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("purpose", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("model", sa.String(), nullable=False),
        sa.Column("base_url", sa.String(), nullable=False),
        sa.Column("credential_ref", sa.String(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "adapter_settings",
        sa.Column("id", sa.String(80), primary_key=True),
        sa.Column("label", sa.String(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
    )
    op.add_column("benchmark_run_jobs", sa.Column("snapshot", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("benchmark_run_jobs", "snapshot")
    op.drop_table("adapter_settings")
    op.drop_table("web_model_profiles")
