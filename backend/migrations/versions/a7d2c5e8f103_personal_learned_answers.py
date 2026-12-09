"""learned answers: personal (opt-in, encrypted)

Revision ID: a7d2c5e8f103
Revises: f3c9d2a7e1b4
Create Date: 2026-12-09 18:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a7d2c5e8f103"
down_revision: Union[str, Sequence[str], None] = "f3c9d2a7e1b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("learned_answers") as batch:
        batch.add_column(sa.Column("personal", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("learned_answers") as batch:
        batch.drop_column("personal")
