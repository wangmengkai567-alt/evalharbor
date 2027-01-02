"""Keep local model connections separate from authenticated accounts."""

import sqlalchemy as sa
from alembic import op

revision = "a2e_model_profile_owner"
down_revision = "a2e_workspace_revision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing profiles have no proven account owner. Keep them in local mode.
    with op.batch_alter_table("web_model_profiles") as batch:
        batch.add_column(sa.Column("owner_id", sa.Integer(), nullable=True))
        batch.create_foreign_key(
            "fk_web_model_profiles_owner_id_users", "users", ["owner_id"], ["id"],
            ondelete="CASCADE",
        )
        batch.create_index("ix_web_model_profiles_owner_id", ["owner_id"])


def downgrade() -> None:
    with op.batch_alter_table("web_model_profiles") as batch:
        batch.drop_index("ix_web_model_profiles_owner_id")
        batch.drop_constraint("fk_web_model_profiles_owner_id_users", type_="foreignkey")
        batch.drop_column("owner_id")
