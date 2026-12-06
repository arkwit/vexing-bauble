import os
import sys
import threading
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
# See _use_write_ahead_log; 0 turns memory mapping off.
MEMORY_MAP_BYTES = (1 << 30) if sys.maxsize > 2**32 else 0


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
    event.listen(database_engine, "before_cursor_execute", _note_write)
    event.listen(database_engine.pool, "checkin", _count_finished_write)
    return database_engine


def _use_write_ahead_log(dbapi_connection, _connection_record) -> None:
    # With SQLite's default rollback journal, a write locks readers out until
    # it commits. On a Raspberry Pi, the catalog sync's batches hold that lock
    # past the readers' timeout, and every page failed with HTTP 500 while it
    # ran. With a write-ahead log, reads see the last commit and never wait.
    # The database file remembers the mode.
    dbapi_connection.execute("PRAGMA journal_mode=WAL")
    # Copy the log into the database file once it holds 40 MB rather than
    # SQLite's 4 MB: a batch of the catalog sync writes that much, so each of
    # its commits copied the log into the 220 MB file, a third of a sync's
    # writing (PERFORMANCE.md, P7). Commits still wait for the disk
    # (synchronous stays FULL), so a power cut loses nothing saved.
    dbapi_connection.execute("PRAGMA wal_autocheckpoint=10000")
    # Read the file through memory mapping, from the operating system's file
    # cache: the catalog makes it some 220 MB, your cards lie scattered in it,
    # and SQLite's own 2 MB cache read them anew with every request
    # (GET /collection's queries took 95 instead of 26 ms). Each connection
    # maps the whole file, and the pool keeps 5 connections and opens up to
    # 15: a 64-bit Python (Raspberry Pi OS 64-bit) has address space to
    # spare, a 32-bit one only some 3 GB for everything, and could run out
    # of it for the next large answer, so it reads as before instead.
    dbapi_connection.execute(f"PRAGMA mmap_size={MEMORY_MAP_BYTES}")


# How often a connection that wrote has finished: GET /collection keeps its
# answer until this changes (collection_data.py).
_data_version = 0
_data_version_lock = threading.Lock()


def data_version() -> int:
    """Changes after every write through an engine of create_database_engine.

    Read it before reading the data it stands for: a write that finishes in
    between changes it again, so an answer kept under the old number is
    thrown away rather than kept stale. Anything but a SELECT counts as a
    write; counting too often only costs a rebuild.
    """
    return _data_version


def _note_write(connection, _cursor, statement, _parameters, _context, _executemany) -> None:
    if statement.lstrip()[:6].upper() != "SELECT":
        connection.info["wrote"] = True


def _count_finished_write(_dbapi_connection, connection_record) -> None:
    # A connection goes back to the pool after its transaction has committed
    # or rolled back, so the new data is readable by the time the number
    # changes.
    if connection_record.info.pop("wrote", False):
        global _data_version
        with _data_version_lock:
            _data_version += 1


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
