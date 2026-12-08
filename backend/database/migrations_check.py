"""Fail fast when the database schema is older than the code.

Without this, a missing `alembic upgrade head` shows up later as 500s on
random endpoints (e.g. "no such column" on sign-in refresh).
"""

from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory

from database.connection import engine


BACKEND_DIR = Path(__file__).resolve().parents[1]


def pending_migration_message() -> str | None:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    heads = set(ScriptDirectory.from_config(config).get_heads())

    with engine.connect() as connection:
        current = set(MigrationContext.configure(connection).get_current_heads())

    if current == heads:
        return None

    return (
        f"Database schema is at {sorted(current) or 'no revision'}, "
        f"code expects {sorted(heads)}. Run: uv run alembic upgrade head"
    )
