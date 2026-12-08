"""store each run's workflow mode (job search vs application draft)

Revision ID: c5e2a9d47b10
Revises: b3d8f1a6c2e9
Create Date: 2026-12-08 14:00:00

"""
import json
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c5e2a9d47b10"
down_revision: Union[str, Sequence[str], None] = "b3d8f1a6c2e9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("agent_runs") as batch_op:
        batch_op.add_column(sa.Column("workflow_mode", sa.String(length=20), nullable=True))
        batch_op.create_index("ix_agent_runs_workflow_mode", ["workflow_mode"], unique=False)

    bind = op.get_bind()

    # 1. Existing runs: the mode was recorded in the "workflow_started" event.
    rows = bind.execute(sa.text(
        "SELECT run_id, detail_json FROM audit_events WHERE event_type = 'workflow_started'"
    )).fetchall()

    for run_id, detail in rows:
        if isinstance(detail, str):
            try:
                detail = json.loads(detail)
            except ValueError:
                detail = {}
        mode = (detail or {}).get("workflow_mode")

        if mode in ("discover", "prepare"):
            bind.execute(
                sa.text("UPDATE agent_runs SET workflow_mode = :mode WHERE id = :id"),
                {"mode": mode, "id": run_id},
            )

    # 2. Runs without that event: a thread that owns an approval is a draft.
    bind.execute(sa.text(
        "UPDATE agent_runs SET workflow_mode = 'prepare' "
        "WHERE workflow_mode IS NULL AND thread_id IN (SELECT thread_id FROM approvals)"
    ))
    bind.execute(sa.text(
        "UPDATE agent_runs SET workflow_mode = 'discover' WHERE workflow_mode IS NULL"
    ))


def downgrade() -> None:
    with op.batch_alter_table("agent_runs") as batch_op:
        batch_op.drop_index("ix_agent_runs_workflow_mode")
        batch_op.drop_column("workflow_mode")
