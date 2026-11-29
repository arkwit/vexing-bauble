import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import database
from support import DatabaseTestCase


class MissingFolderTest(unittest.TestCase):
    def test_the_database_folder_is_created_when_missing(self):
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        database_path = Path(directory.name) / "data" / "collection.db"
        engine = database.create_database_engine(f"sqlite:///{database_path}")
        self.addCleanup(engine.dispose)

        with patch.object(database, "engine", engine):
            database.create_db_and_tables()

        self.assertTrue(database_path.exists())


class WriteAheadLogTest(DatabaseTestCase):
    def test_the_database_uses_a_write_ahead_log(self):
        with self.engine.connect() as connection:
            mode = connection.exec_driver_sql("PRAGMA journal_mode").scalar()
        self.assertEqual(mode, "wal")

    def test_reads_do_not_wait_for_a_write_in_progress(self):
        # What the catalog sync does on a Raspberry Pi: one batch holds the
        # write lock for seconds. Pages must still load meanwhile.
        with self.engine.connect():
            pass  # the first connection switches the file to WAL

        with closing(sqlite3.connect(self.database_path, isolation_level=None)) as writer:
            writer.execute("BEGIN EXCLUSIVE")
            writer.execute("CREATE TABLE sync_batch (value INTEGER)")
            writer.execute("INSERT INTO sync_batch VALUES (1)")

            # A short timeout: with a rollback journal this read would fail
            # with "database is locked" instead of waiting for the commit.
            with closing(sqlite3.connect(self.database_path, timeout=0.2)) as reader:
                count = reader.execute("SELECT count(*) FROM location").fetchone()[0]
                self.assertEqual(count, 0)
                # The read sees the last commit, not the batch in progress.
                tables = {
                    row[0]
                    for row in reader.execute("SELECT name FROM sqlite_master")
                }
                self.assertNotIn("sync_batch", tables)

            writer.execute("ROLLBACK")
