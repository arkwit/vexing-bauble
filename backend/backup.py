"""Downloadable backups: a consistent snapshot of the whole database, zipped.

Unlike the automatic backups before a migration (migrations.py), these are
made on request and handed to the user; nothing stays on the server.
"""

import sqlite3
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

RESTORE_NOTE = """Vexing Bauble backup, created {created}.

collection.db is a complete copy of the database: every copy, location and
purchase, plus the card catalog.

To restore it:
1. Stop the backend.
2. Move backend/collection.db somewhere safe, then put collection.db from
   this archive in its place. Delete collection.db-wal and collection.db-shm
   next to it if they are there: they belong to the old database.
3. Start the backend. A backup from an older version is migrated
   automatically (with a backup of its own first).
"""


def create_backup_archive(
    database_path: Path, directory: Path, now: datetime | None = None
) -> Path:
    """Writes vexing-bauble-backup-<time>.zip into `directory` and returns it."""
    now = now or datetime.now()
    snapshot = directory / "collection.db"
    # VACUUM INTO reads one consistent state, even while the app keeps
    # writing, and leaves out free pages, so the copy is never larger.
    source = f"{database_path.resolve().as_uri()}?mode=ro"
    with closing(sqlite3.connect(source, uri=True)) as connection:
        connection.execute("VACUUM INTO ?", (str(snapshot),))

    archive = directory / f"vexing-bauble-backup-{now:%Y-%m-%d_%H-%M-%S}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zip_file:
        zip_file.write(snapshot, "collection.db")
        zip_file.writestr(
            "README.txt", RESTORE_NOTE.format(created=f"{now:%Y-%m-%d %H:%M}")
        )
    snapshot.unlink()
    return archive
