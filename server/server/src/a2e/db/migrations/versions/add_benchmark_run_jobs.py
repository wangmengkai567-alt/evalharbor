"""Persist benchmark runs submitted from the evaluation workspace."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_benchmark_run_jobs"
down_revision = "aba52fffe1a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "benchmark_run_jobs",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("request_fingerprint", sa.String(64), nullable=False),
        sa.Column("dataset", sa.String(), nullable=False),
        sa.Column("agent", sa.String(), nullable=False),
        sa.Column("n", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("message", sa.String(), nullable=False),
        sa.Column("experiment_id", sa.String(), nullable=True),
        sa.Column("lease_expires_at", sa.Float(), nullable=False),
        sa.Column(
            "created_at", sa.TIMESTAMP(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("benchmark_run_jobs")
