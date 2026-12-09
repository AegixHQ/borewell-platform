"""platform-spine: contractor approval status

Revision ID: 0007
Revises: 0006
"""
from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "users",
        sa.Column("approval_status", sa.String(length=16), nullable=False, server_default="active"),
    )


def downgrade():
    op.drop_column("users", "approval_status")
