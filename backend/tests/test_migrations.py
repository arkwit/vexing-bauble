import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from sqlmodel import SQLModel, create_engine

import migrations
import models  # noqa: F401  (registers the tables in SQLModel.metadata)


def connect(path: Path) -> closing[sqlite3.Connection]:
    return closing(sqlite3.connect(path))


def user_version(path: Path) -> int:
    with connect(path) as connection:
        return connection.execute("PRAGMA user_version").fetchone()[0]


def schema_snapshot(path: Path) -> list[tuple]:
    with connect(path) as connection:
        return connection.execute(
            "SELECT type, name, sql FROM sqlite_master ORDER BY type, name"
        ).fetchall()


def table_shape(connection: sqlite3.Connection, table: str) -> dict:
    """Columns, indexes and foreign keys, independent of the DDL's formatting."""
    return {
        "columns": [
            # name, type, notnull, primary key
            (row[1], row[2].upper(), row[3], row[5])
            for row in connection.execute(f"PRAGMA table_info({table})")
        ],
        "indexes": {
            row[1]: (
                row[2],
                [
                    column[2]
                    for column in connection.execute(f"PRAGMA index_info({row[1]})")
                ],
            )
            for row in connection.execute(f"PRAGMA index_list({table})")
            if not row[1].startswith("sqlite_autoindex")
        },
        "foreign_keys": sorted(
            (row[2], row[3], row[4])
            for row in connection.execute(f"PRAGMA foreign_key_list({table})")
        ),
    }


class MigrationTestCase(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.database_path = self.directory / "collection.db"
        self.backup_directory = self.directory / "backups"

    def migrate(self):
        return migrations.migrate(self.database_path, self.backup_directory)

    def backups(self) -> list[Path]:
        if not self.backup_directory.exists():
            return []
        return sorted(self.backup_directory.iterdir())


class FreshDatabaseTests(MigrationTestCase):
    def test_new_database_is_created_at_the_newest_version_without_backup(self):
        self.assertIsNone(self.migrate())

        self.assertEqual(user_version(self.database_path), len(migrations.MIGRATIONS))
        self.assertEqual(self.backups(), [])

    def test_migrated_schema_matches_the_models(self):
        # Fails when models.py changes without a matching migration (or the
        # other way round).
        self.migrate()
        models_path = self.directory / "models.db"
        engine = create_engine(f"sqlite:///{models_path}")
        try:
            SQLModel.metadata.create_all(engine)
        finally:
            engine.dispose()

        with connect(self.database_path) as migrated, connect(models_path) as expected:
            for table in SQLModel.metadata.tables:
                with self.subTest(table=table):
                    migrated_shape = table_shape(migrated, table)
                    expected_shape = table_shape(expected, table)
                    self.assertEqual(migrated_shape["columns"], expected_shape["columns"])
                    self.assertEqual(
                        migrated_shape["foreign_keys"], expected_shape["foreign_keys"]
                    )
                    # Migrations may add indexes the models do not declare.
                    for name, index in expected_shape["indexes"].items():
                        self.assertEqual(migrated_shape["indexes"].get(name), index)


class ExistingDatabaseTests(MigrationTestCase):
    def create_pre_versioning_database(self):
        """A database as the code before versioning left it: full schema,
        user_version 0, some data."""
        self.migrate()
        with connect(self.database_path) as connection:
            connection.executescript(
                """
                INSERT INTO card (id, oracle_id, name) VALUES (1, 'o1', 'Sol Ring');
                INSERT INTO printing (id, card_id, scryfall_id, set_code, collector_number)
                    VALUES (1, 1, 's1', 'c21', '263');
                INSERT INTO binder (id, name, color) VALUES (1, 'Sauron Deck', '#5b9465');
                INSERT INTO ownedcopy (id, printing_id, binder_id, condition, finish, language)
                    VALUES (1, 1, 1, 'Near Mint', 'Foil', 'English');
                PRAGMA user_version = 0;
                """
            )
        for backup in self.backups():
            backup.unlink()

    def test_pre_versioning_database_is_backed_up_and_stamped_unchanged(self):
        self.create_pre_versioning_database()
        schema_before = schema_snapshot(self.database_path)

        backup_path = self.migrate()

        self.assertEqual(schema_snapshot(self.database_path), schema_before)
        self.assertEqual(user_version(self.database_path), len(migrations.MIGRATIONS))
        self.assertEqual(self.backups(), [backup_path])
        self.assertTrue(backup_path.name.endswith("-v0.db"))
        with connect(backup_path) as backup:
            self.assertEqual(backup.execute("PRAGMA user_version").fetchone()[0], 0)
            self.assertEqual(
                backup.execute("SELECT binder_id FROM ownedcopy").fetchall(), [(1,)]
            )
            self.assertEqual(
                backup.execute(
                    "SELECT rowid FROM card_name_search "
                    "WHERE card_name_search MATCH '\"ring\"'"
                ).fetchall(),
                [(1,)],
            )

    def test_up_to_date_database_is_left_alone(self):
        self.migrate()

        self.assertIsNone(self.migrate())
        self.assertEqual(self.backups(), [])

    def test_failed_migration_is_rolled_back(self):
        self.create_pre_versioning_database()
        self.migrate()
        for backup in self.backups():
            backup.unlink()

        def broken_migration(connection):
            connection.execute("CREATE TABLE half_done (id INTEGER)")
            connection.execute("ALTER TABLE card ADD COLUMN half_done TEXT")
            raise RuntimeError("migration failed")

        with patch.object(
            migrations, "MIGRATIONS", [*migrations.MIGRATIONS, broken_migration]
        ):
            with self.assertRaisesRegex(RuntimeError, "migration failed"):
                self.migrate()

        self.assertEqual(user_version(self.database_path), len(migrations.MIGRATIONS))
        with connect(self.database_path) as connection:
            self.assertFalse(migrations._table_exists(connection, "half_done"))
            self.assertNotIn("half_done", migrations._column_names(connection, "card"))
        # The backup from before the attempt stays for manual recovery.
        [backup] = self.backups()
        self.assertTrue(backup.name.endswith(f"-v{len(migrations.MIGRATIONS)}.db"))

    def test_database_from_newer_code_is_refused(self):
        self.migrate()
        with connect(self.database_path) as connection:
            connection.execute(f"PRAGMA user_version = {len(migrations.MIGRATIONS) + 1}")

        with self.assertRaisesRegex(RuntimeError, "only knows versions up to"):
            self.migrate()


class BackupTests(MigrationTestCase):
    def test_only_the_newest_backups_are_kept(self):
        self.migrate()
        with connect(self.database_path) as connection:
            written = [
                migrations.backup_database(
                    connection, "collection", 1, self.backup_directory, keep=2
                )
                for _ in range(3)
            ]

        self.assertEqual(self.backups(), sorted(written[1:]))


if __name__ == "__main__":
    unittest.main()
