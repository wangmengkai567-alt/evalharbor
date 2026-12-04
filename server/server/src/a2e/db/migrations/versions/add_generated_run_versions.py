"""Record the immutable dataset version for generated evaluation jobs."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_generated_run_versions"
down_revision = "a2e_benchmark_run_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("benchmark_run_jobs", sa.Column("dataset_version_id", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("benchmark_run_jobs", "dataset_version_id")
