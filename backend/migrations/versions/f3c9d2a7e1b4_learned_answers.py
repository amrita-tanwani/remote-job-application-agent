"""answers learned from the user's own form submissions

Revision ID: f3c9d2a7e1b4
Revises: e8a4c2f9b6d1
Create Date: 2026-12-09 16:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f3c9d2a7e1b4"
down_revision: Union[str, Sequence[str], None] = "e8a4c2f9b6d1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "learned_answers",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("question", sa.String(length=400), nullable=False),
        sa.Column("question_key", sa.String(length=400), nullable=False),
        sa.Column("field_type", sa.String(length=20), nullable=False),
        sa.Column("answer_json", sa.JSON(), nullable=False),
        sa.Column("source_host", sa.String(length=255), nullable=True),
        sa.Column("use_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("used_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "question_key"),
    )
    op.create_index("ix_learned_answers_id", "learned_answers", ["id"])
    op.create_index("ix_learned_answers_user_id", "learned_answers", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_learned_answers_user_id", table_name="learned_answers")
    op.drop_index("ix_learned_answers_id", table_name="learned_answers")
    op.drop_table("learned_answers")
