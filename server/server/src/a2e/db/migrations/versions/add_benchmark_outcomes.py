"""Store the verified outcome and counts at job completion."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_benchmark_outcomes"
down_revision = "a2e_generated_run_versions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("benchmark_run_jobs", sa.Column("outcome", sa.String(), nullable=True))
    op.add_column("benchmark_run_jobs", sa.Column("summary", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("benchmark_run_jobs", "summary")
    op.drop_column("benchmark_run_jobs", "outcome")
