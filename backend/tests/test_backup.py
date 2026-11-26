import io
import sqlite3
import tempfile
import unittest
import zipfile
from contextlib import closing
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from backup import create_backup_archive
from migrations import MIGRATIONS
from models import Card, OwnedCopy, Printing
from support import ApiTestCase, DatabaseTestCase


class BackupTestMixin:
    def add_copy(self) -> None:
        with self.session() as session:
            card = Card(oracle_id="oracle", name="Lightning Bolt")
            session.add(card)
            session.flush()
            printing = Printing(
                card_id=card.id,
                scryfall_id="bolt",
                set_code="lea",
                collector_number="161",
                set_name="Limited Edition Alpha",
            )
            session.add(printing)
            session.flush()
            session.add(
                OwnedCopy(printing_id=printing.id, condition="Near Mint", finish="Nonfoil")
            )
            session.commit()

    def assert_restorable(self, database_bytes: bytes) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        restored = Path(directory.name) / "collection.db"
        restored.write_bytes(database_bytes)
        with closing(sqlite3.connect(restored)) as connection:
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone(), ("ok",))
            self.assertEqual(
                connection.execute("PRAGMA user_version").fetchone(), (len(MIGRATIONS),)
            )
            self.assertEqual(
                connection.execute("SELECT count(*) FROM ownedcopy").fetchone(), (1,)
            )


class BackupArchiveTests(BackupTestMixin, DatabaseTestCase):
    def test_archive_holds_a_restorable_database_and_instructions(self):
        self.add_copy()
        directory = Path(self.database_path).parent / "out"
        directory.mkdir()

        archive = create_backup_archive(
            self.database_path, directory, datetime(2026, 11, 26, 14, 3, 9)
        )

        self.assertEqual(archive.name, "vexing-bauble-backup-2026-11-26_14-03-09.zip")
        self.assertEqual(sorted(p.name for p in directory.iterdir()), [archive.name])
        with zipfile.ZipFile(archive) as zip_file:
            self.assertEqual(sorted(zip_file.namelist()), ["README.txt", "collection.db"])
            self.assertIn("2026-11-26 14:03", zip_file.read("README.txt").decode())
            self.assert_restorable(zip_file.read("collection.db"))


class BackupEndpointTests(BackupTestMixin, ApiTestCase):
    def test_backup_downloads_as_zip_and_leaves_nothing_behind(self):
        self.add_copy()
        workspace = Path(self.database_path).parent / "backup-workspace"
        workspace.mkdir()
        with patch.object(tempfile, "mkdtemp", return_value=str(workspace)):
            response = self.client.get("/backup")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["content-type"], "application/zip")
        self.assertRegex(
            response.headers["content-disposition"],
            r'attachment; filename="vexing-bauble-backup-[\d_-]+\.zip"',
        )
        with zipfile.ZipFile(io.BytesIO(response.content)) as zip_file:
            self.assert_restorable(zip_file.read("collection.db"))
        self.assertFalse(workspace.exists())

    def test_collection_includes_the_set_name(self):
        self.add_copy()

        printing = self.client.get("/collection").json()[0]["printings"][0]

        self.assertEqual(printing["set_name"], "Limited Edition Alpha")


if __name__ == "__main__":
    unittest.main()
