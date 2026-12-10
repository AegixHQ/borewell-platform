"""Persist the verified job-site coordinates with each booking request.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-10
"""
from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("booking_requests") as batch_op:
        batch_op.add_column(sa.Column("job_lat", sa.Float(), nullable=True))
        batch_op.add_column(sa.Column("job_lng", sa.Float(), nullable=True))


def downgrade():
    with op.batch_alter_table("booking_requests") as batch_op:
        batch_op.drop_column("job_lng")
        batch_op.drop_column("job_lat")
