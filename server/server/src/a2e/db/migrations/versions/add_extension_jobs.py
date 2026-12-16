"""Persist extension jobs separately from benchmark execution."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_extension_jobs"
down_revision = "a2e_web_model_profiles"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "extension_jobs",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "experiment_id", sa.Integer(), sa.ForeignKey("experiments.id", ondelete="CASCADE"),
            nullable=False, index=True,
        ),
        sa.Column("active_experiment", sa.Integer(), unique=True),
        sa.Column("selection", sa.JSON(), nullable=False),
        sa.Column("progress", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("message", sa.String(), nullable=False),
        sa.Column("lease_expires_at", sa.Float(), nullable=False),
        sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("extension_jobs")
