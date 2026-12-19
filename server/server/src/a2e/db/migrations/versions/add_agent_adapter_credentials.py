"""Store Web-managed external agent settings and encrypted access tokens."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_agent_adapter_credentials"
down_revision = "a2e_model_profile_api_key"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("adapter_settings") as batch:
        batch.add_column(sa.Column("version", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("knowledge_base_ids", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("encrypted_access_token", sa.LargeBinary(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("adapter_settings") as batch:
        batch.drop_column("encrypted_access_token")
        batch.drop_column("knowledge_base_ids")
        batch.drop_column("version")
