import os
from pathlib import Path

from sqlalchemy import Engine, event
from sqlmodel import create_engine, Session

from migrations import migrate

# VEXING_BAUBLE_DATABASE points the backend at another file; the test runner
# uses it so that no test can touch the real collection.
DATABASE_PATH = Path(
    os.environ.get("VEXING_BAUBLE_DATABASE")
    or Path(__file__).resolve().parent / "collection.db"
)
DATABASE_URL = f"sqlite:///{DATABASE_PATH}"


def create_database_engine(url: str) -> Engine:
    """The engine for the collection database; the tests use it too.

    A write waits up to 30 s for another write to finish instead of SQLite's
    default 5 s: on a Raspberry Pi, one batch of the catalog sync takes longer
    than that.
    """
    database_engine = create_engine(
        url, connect_args={"check_same_thread": False, "timeout": 30}
    )
    event.listen(database_engine, "connect", _use_write_ahead_log)
    return database_engine


def _use_write_ahead_log(dbapi_connection, _connection_record) -> None:
    # With SQLite's default rollback journal, a write locks readers out until
    # it commits. On a Raspberry Pi, the catalog sync's batches hold that lock
    # past the readers' timeout, and every page failed with HTTP 500 while it
    # ran. With a write-ahead log, reads see the last commit and never wait.
    # The database file remembers the mode.
    dbapi_connection.execute("PRAGMA journal_mode=WAL")


engine = create_database_engine(DATABASE_URL)


def create_db_and_tables():
    """Create the database or upgrade it to the newest schema (migrations.py).

    Pending migrations are preceded by a backup in a "backups" folder next to
    the database.
    """
    database_path = Path(engine.url.database)
    # SQLite creates a missing file but not a missing folder, and the backend
    # would fail to start (e.g. a fresh Raspberry Pi without its data folder).
    database_path.parent.mkdir(parents=True, exist_ok=True)
    migrate(database_path)


def get_session():
    with Session(engine) as session:
        yield session
