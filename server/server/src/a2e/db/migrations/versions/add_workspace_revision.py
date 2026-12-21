"""Track changes to the workspace catalog in the database."""

from alembic import op
from sqlalchemy import MetaData

from a2e.db.workspace_revision import define_workspace_revision

revision = "a2e_workspace_revision"
down_revision = "a2e_agent_workspaces"
branch_labels = None
depends_on = None


def upgrade() -> None:
    define_workspace_revision(MetaData()).create(op.get_bind())


def downgrade() -> None:
    define_workspace_revision(MetaData()).drop(op.get_bind())
