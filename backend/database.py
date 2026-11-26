import os
from pathlib import Path

from sqlmodel import create_engine, Session

from migrations import migrate

# VEXING_BAUBLE_DATABASE points the backend at another file; the test runner
# uses it so that no test can touch the real collection.
DATABASE_PATH = Path(
    os.environ.get("VEXING_BAUBLE_DATABASE")
    or Path(__file__).resolve().parent / "collection.db"
)
DATABASE_URL = f"sqlite:///{DATABASE_PATH}"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})


def create_db_and_tables():
    """Create the database or upgrade it to the newest schema (migrations.py).

    Pending migrations are preceded by a backup in a "backups" folder next to
    the database.
    """
    migrate(Path(engine.url.database))


def get_session():
    with Session(engine) as session:
        yield session
