"""Track task ownership and provenance across execution and grading."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_job_lineage"
down_revision = "a2e_extension_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("benchmark_run_jobs", "extension_jobs"):
        op.add_column(table, sa.Column("owner_id", sa.String(), nullable=True))
        op.add_column(table, sa.Column("parent_id", sa.String(32), nullable=True))


def downgrade() -> None:
    for table in ("benchmark_run_jobs", "extension_jobs"):
        op.drop_column(table, "parent_id")
        op.drop_column(table, "owner_id")
