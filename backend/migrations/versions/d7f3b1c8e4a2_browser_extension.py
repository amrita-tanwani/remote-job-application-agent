"""browser extension: tokens, pairing codes, apply sessions

Revision ID: d7f3b1c8e4a2
Revises: c5e2a9d47b10
Create Date: 2026-12-08 16:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d7f3b1c8e4a2"
down_revision: Union[str, Sequence[str], None] = "c5e2a9d47b10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "extension_tokens",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("label", sa.String(length=100), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_extension_tokens_id", "extension_tokens", ["id"])
    op.create_index("ix_extension_tokens_user_id", "extension_tokens", ["user_id"])
    op.create_index("ix_extension_tokens_token_hash", "extension_tokens", ["token_hash"], unique=True)

    op.create_table(
        "extension_pairing_codes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("used_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_extension_pairing_codes_id", "extension_pairing_codes", ["id"])
    op.create_index("ix_extension_pairing_codes_user_id", "extension_pairing_codes", ["user_id"])
    op.create_index("ix_extension_pairing_codes_code_hash", "extension_pairing_codes", ["code_hash"], unique=True)

    op.create_table(
        "apply_sessions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("public_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("application_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.Column("end_reason", sa.String(length=20), nullable=True),
        sa.ForeignKeyConstraint(["application_id"], ["applications.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_apply_sessions_id", "apply_sessions", ["id"])
    op.create_index("ix_apply_sessions_user_id", "apply_sessions", ["user_id"])
    op.create_index("ix_apply_sessions_public_id", "apply_sessions", ["public_id"], unique=True)


def downgrade() -> None:
    op.drop_table("apply_sessions")
    op.drop_table("extension_pairing_codes")
    op.drop_table("extension_tokens")
