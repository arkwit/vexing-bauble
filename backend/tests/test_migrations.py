import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from sqlmodel import Session, SQLModel, create_engine

import activity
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

    def migrate_to(self, version: int):
        """Migrate as code that only knew the first `version` migrations."""
        with patch.object(migrations, "MIGRATIONS", migrations.MIGRATIONS[:version]):
            return self.migrate()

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
        self.migrate_to(1)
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

        backup_path = self.migrate_to(1)

        self.assertEqual(schema_snapshot(self.database_path), schema_before)
        self.assertEqual(user_version(self.database_path), 1)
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


class ActivityLogMigrationTests(MigrationTestCase):
    """Version 2: activity log, binder and copy ids that are never reused."""

    COPIES = "SELECT * FROM ownedcopy ORDER BY id"
    BINDERS = "SELECT * FROM binder ORDER BY id"

    def fill_version_1(self):
        self.migrate_to(1)
        with connect(self.database_path) as connection:
            connection.executescript(
                """
                INSERT INTO card (id, oracle_id, name) VALUES (1, 'o1', 'Sol Ring');
                INSERT INTO printing (id, card_id, scryfall_id, set_code, collector_number)
                    VALUES (1, 1, 's1', 'c21', '263');
                INSERT INTO binder (id, name, color, cover_printing_id)
                    VALUES (1, 'Sauron Deck', '#123456', 1), (2, 'Box', '#5b9465', NULL);
                INSERT INTO ownedcopy (id, printing_id, binder_id, condition, finish,
                        language, purchase_price, purchase_date, notes)
                    VALUES (1, 1, 1, 'Near Mint', 'Foil', 'English', 0.36, '2025-09-02', 'a'),
                           (2, 1, NULL, 'excellent', 'Nonfoil', 'German', NULL, NULL, NULL),
                           (3, 1, 2, 'Near Mint', 'Paper/Proxy', 'English', 1.5, NULL, NULL);
                """
            )

    def test_rows_survive_and_deleted_ids_are_not_reused(self):
        self.fill_version_1()
        with connect(self.database_path) as connection:
            copies, binders = (
                connection.execute(self.COPIES).fetchall(),
                connection.execute(self.BINDERS).fetchall(),
            )

        backup_path = self.migrate_to(2)

        self.assertTrue(backup_path.name.endswith("-v1.db"))
        self.assertEqual(user_version(self.database_path), 2)
        with connect(self.database_path) as connection:
            self.assertEqual(connection.execute(self.COPIES).fetchall(), copies)
            self.assertEqual(connection.execute(self.BINDERS).fetchall(), binders)
            self.assertTrue(migrations._table_exists(connection, "activitylog"))
            # The highest ids are deleted; new rows still get higher ones.
            connection.executescript(
                """
                DELETE FROM ownedcopy WHERE id = 3;
                DELETE FROM binder WHERE id = 2;
                INSERT INTO ownedcopy (printing_id, condition, finish, language)
                    VALUES (1, 'Near Mint', 'Nonfoil', 'English');
                INSERT INTO binder (name, color) VALUES ('New', '#000000');
                """
            )
            self.assertEqual(
                connection.execute("SELECT max(id) FROM ownedcopy").fetchone(), (4,)
            )
            self.assertEqual(
                connection.execute("SELECT max(id) FROM binder").fetchone(), (3,)
            )

    def test_legacy_database_with_added_columns_is_rebuilt(self):
        # Tables from before binders had colors or copies had binders.
        with connect(self.database_path) as connection:
            connection.executescript(
                """
                CREATE TABLE card (id INTEGER PRIMARY KEY, oracle_id VARCHAR NOT NULL,
                    name VARCHAR NOT NULL);
                CREATE TABLE printing (id INTEGER PRIMARY KEY, card_id INTEGER NOT NULL,
                    scryfall_id VARCHAR NOT NULL, set_code VARCHAR NOT NULL,
                    collector_number VARCHAR NOT NULL);
                CREATE TABLE binder (id INTEGER PRIMARY KEY, name VARCHAR(80) NOT NULL);
                CREATE TABLE ownedcopy (id INTEGER PRIMARY KEY, printing_id INTEGER NOT NULL,
                    condition VARCHAR NOT NULL, finish VARCHAR NOT NULL,
                    language VARCHAR NOT NULL, purchase_price NUMERIC,
                    purchase_date DATE, notes VARCHAR);
                INSERT INTO card VALUES (1, 'o1', 'Sol Ring');
                INSERT INTO printing VALUES (1, 1, 's1', 'c21', '263');
                INSERT INTO binder VALUES (5, 'Old Binder');
                INSERT INTO ownedcopy VALUES (7, 1, 'Near Mint', 'Foil', 'English', 2, NULL, NULL);
                """
            )

        self.migrate_to(2)

        with connect(self.database_path) as connection:
            self.assertEqual(
                connection.execute(self.BINDERS).fetchall(),
                [(5, "Old Binder", "#5b9465", None)],
            )
            self.assertEqual(
                connection.execute(self.COPIES).fetchall(),
                [(7, 1, None, "Near Mint", "Foil", "English", 2, None, None)],
            )


class LocationMigrationTests(MigrationTestCase):
    """Version 3: binders become storage locations of type "binder"."""

    fill_version_1 = ActivityLogMigrationTests.fill_version_1
    LOCATION = "id, name, color, cover_printing_id, kind, storage_type"

    def test_binders_become_locations_and_old_history_still_undoes(self):
        self.fill_version_1()
        self.migrate_to(2)
        # Binder 2 was deleted in version 2, which unassigned copy 3.
        deleted_binder = {
            "binder": {"id": 2, "name": "Box", "color": "#5b9465", "cover_printing_id": None},
            "updated": [
                {"id": 3, "before": {"binder_id": 2}, "after": {"binder_id": None}}
            ],
        }
        with connect(self.database_path) as connection:
            connection.execute("UPDATE ownedcopy SET binder_id = NULL WHERE id = 3")
            connection.execute("DELETE FROM binder WHERE id = 2")
            connection.execute(
                "INSERT INTO activitylog (created_at, action, summary, payload) "
                "VALUES ('2026-11-26 10:00:00', 'binder_delete', ?, ?)",
                ("Deleted the binder Box (1 copy now unassigned)", json.dumps(deleted_binder)),
            )
            connection.commit()

        self.migrate()

        with connect(self.database_path) as connection:
            self.assertFalse(migrations._table_exists(connection, "binder"))
            self.assertEqual(
                connection.execute(f"SELECT {self.LOCATION} FROM location").fetchall(),
                [(1, "Sauron Deck", "#123456", 1, "storage", "binder")],
            )
            self.assertEqual(
                connection.execute(
                    "SELECT id, location_id FROM ownedcopy ORDER BY id"
                ).fetchall(),
                [(1, 1), (2, None), (3, None)],
            )
            action, summary, payload = connection.execute(
                "SELECT action, summary, payload FROM activitylog"
            ).fetchone()
            self.assertEqual(action, "location_delete")
            self.assertEqual(summary, "Deleted the location Box (1 copy now unassigned)")
            self.assertEqual(
                json.loads(payload),
                {
                    "location": deleted_binder["binder"],
                    "updated": [
                        {"id": 3, "before": {"location_id": 2}, "after": {"location_id": None}}
                    ],
                },
            )
            # Deleted ids stay used after the rename.
            connection.execute("INSERT INTO location (name, color) VALUES ('New', '#000000')")
            connection.commit()
            self.assertEqual(
                connection.execute("SELECT max(id) FROM location").fetchone(), (3,)
            )

        engine = create_engine(f"sqlite:///{self.database_path}")
        try:
            with Session(engine) as session:
                activity.undo(session, 1)
        finally:
            engine.dispose()
        with connect(self.database_path) as connection:
            self.assertEqual(
                connection.execute(f"SELECT {self.LOCATION} FROM location WHERE id = 2").fetchall(),
                [(2, "Box", "#5b9465", None, "storage", "binder")],
            )
            self.assertEqual(
                connection.execute("SELECT location_id FROM ownedcopy WHERE id = 3").fetchone(),
                (2,),
            )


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
