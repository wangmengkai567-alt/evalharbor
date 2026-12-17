"""Store encrypted API keys for directly configured Web model profiles."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_model_profile_api_key"
down_revision = "a2e_job_lineage"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("web_model_profiles") as batch:
        batch.add_column(sa.Column("encrypted_api_key", sa.LargeBinary(), nullable=True))
        batch.alter_column(
            "credential_ref", existing_type=sa.String(), existing_nullable=False, server_default="",
        )


def downgrade() -> None:
    with op.batch_alter_table("web_model_profiles") as batch:
        batch.drop_column("encrypted_api_key")
        batch.alter_column(
            "credential_ref", existing_type=sa.String(), existing_nullable=False,
            server_default=None,
        )
