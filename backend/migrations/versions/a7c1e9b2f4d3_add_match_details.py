"""add details_json to job_matches and normalise match status

Revision ID: a7c1e9b2f4d3
Revises: d22d3f65005f
Create Date: 2026-12-07 16:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a7c1e9b2f4d3"
down_revision: Union[str, Sequence[str], None] = "d22d3f65005f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("job_matches") as batch_op:
        batch_op.add_column(
            sa.Column("details_json", sa.JSON(), nullable=True)
        )

    # PRD statuses are new / shortlisted / rejected / applied.
    op.execute(
        "UPDATE job_matches SET status = 'new' WHERE status = 'matched'"
    )


def downgrade() -> None:
    with op.batch_alter_table("job_matches") as batch_op:
        batch_op.drop_column("details_json")
