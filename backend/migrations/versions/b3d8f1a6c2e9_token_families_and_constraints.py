"""refresh token families, approval unique key, lookup indexes

Revision ID: b3d8f1a6c2e9
Revises: a7c1e9b2f4d3
Create Date: 2026-12-08 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b3d8f1a6c2e9"
down_revision: Union[str, Sequence[str], None] = "a7c1e9b2f4d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("refresh_tokens") as batch_op:
        batch_op.add_column(sa.Column("family_id", sa.String(length=36), nullable=True))
        batch_op.add_column(sa.Column("revoked_reason", sa.String(length=20), nullable=True))
        batch_op.create_index("ix_refresh_tokens_token_hash", ["token_hash"], unique=True)
        batch_op.create_index("ix_refresh_tokens_family_id", ["family_id"], unique=False)

    # The model has defined this key since v1; the first migration missed it.
    # Drop exact duplicates first (keep the oldest row) so it can be created.
    op.execute(
        """
        DELETE FROM approvals WHERE id NOT IN (
            SELECT MIN(id) FROM approvals GROUP BY user_id, match_id, thread_id
        )
        """
    )
    with op.batch_alter_table("approvals") as batch_op:
        batch_op.create_unique_constraint(
            "uq_approval_user_match_thread", ["user_id", "match_id", "thread_id"]
        )

    op.create_index("ix_jobs_content_hash", "jobs", ["content_hash"], unique=False)
    op.create_index(
        "ix_job_matches_user_job", "job_matches", ["user_id", "job_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_job_matches_user_job", table_name="job_matches")
    op.drop_index("ix_jobs_content_hash", table_name="jobs")

    with op.batch_alter_table("approvals") as batch_op:
        batch_op.drop_constraint("uq_approval_user_match_thread", type_="unique")

    with op.batch_alter_table("refresh_tokens") as batch_op:
        batch_op.drop_index("ix_refresh_tokens_family_id")
        batch_op.drop_index("ix_refresh_tokens_token_hash")
        batch_op.drop_column("revoked_reason")
        batch_op.drop_column("family_id")
