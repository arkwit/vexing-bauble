"""Versioned schema migrations for the SQLite database.

The schema version lives in SQLite's `user_version` header field. On every
start, migrate() applies the migrations newer than that version in order, each
in its own transaction, after backing up the database.

Migrations are plain SQL against the schema that came before them, never the
SQLModel models: the models describe only the newest schema. test_migrations.py
checks that a fresh database migrated to the newest version matches them.

To change the schema, append a function to MIGRATIONS (never edit one that has
shipped) and update models.py to match.
"""

import json
import logging
import sqlite3
from collections.abc import Callable
from contextlib import closing
from datetime import datetime
from pathlib import Path

logger = logging.getLogger(__name__)

# Every backup is a full copy, including the ~200 MB card catalog.
KEEP_BACKUPS = 3


def _table_exists(connection: sqlite3.Connection, name: str) -> bool:
    return (
        connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (name,),
        ).fetchone()
        is not None
    )


def _column_names(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}


# --- Version 1: baseline ----------------------------------------------------
#
# The schema as of November 2026, when versioning was introduced. Databases
# from before that have version 0; this migration brings each of them to the
# same state the old create_db_and_tables() produced: missing tables are
# created (with their indexes), missing legacy columns are added, and the
# search index is set up. On an up-to-date database it changes nothing.

_BASELINE_TABLES: list[tuple[str, str, list[str]]] = [
    (
        "card",
        """
        CREATE TABLE card (
            id INTEGER NOT NULL,
            oracle_id VARCHAR NOT NULL,
            name VARCHAR NOT NULL,
            mana_cost VARCHAR,
            type_line VARCHAR,
            oracle_text VARCHAR,
            latest_scryfall_id VARCHAR,
            latest_set_code VARCHAR,
            latest_set_name VARCHAR,
            latest_collector_number VARCHAR,
            latest_rarity VARCHAR,
            latest_released_at VARCHAR,
            latest_finishes VARCHAR,
            filter_data JSON,
            PRIMARY KEY (id)
        )
        """,
        ["CREATE UNIQUE INDEX ix_card_oracle_id ON card (oracle_id)"],
    ),
    (
        "printing",
        """
        CREATE TABLE printing (
            id INTEGER NOT NULL,
            card_id INTEGER NOT NULL,
            scryfall_id VARCHAR NOT NULL,
            set_code VARCHAR NOT NULL,
            collector_number VARCHAR NOT NULL,
            rarity VARCHAR,
            image_uri VARCHAR,
            small_image_uri VARCHAR,
            art_crop_uri VARCHAR,
            set_name VARCHAR,
            released_at VARCHAR,
            finish_options VARCHAR,
            language VARCHAR,
            eur_price NUMERIC,
            eur_foil_price NUMERIC,
            eur_etched_price NUMERIC,
            filter_data JSON,
            PRIMARY KEY (id),
            FOREIGN KEY(card_id) REFERENCES card (id)
        )
        """,
        ["CREATE UNIQUE INDEX ix_printing_scryfall_id ON printing (scryfall_id)"],
    ),
    (
        "binder",
        """
        CREATE TABLE binder (
            id INTEGER NOT NULL,
            name VARCHAR(80) NOT NULL,
            color VARCHAR NOT NULL,
            cover_printing_id INTEGER,
            PRIMARY KEY (id),
            FOREIGN KEY(cover_printing_id) REFERENCES printing (id)
        )
        """,
        ["CREATE UNIQUE INDEX ix_binder_name ON binder (name)"],
    ),
    (
        "scryfallcatalogstate",
        """
        CREATE TABLE scryfallcatalogstate (
            id INTEGER NOT NULL,
            bulk_updated_at VARCHAR NOT NULL,
            price_data_version INTEGER NOT NULL,
            filter_data_version INTEGER NOT NULL,
            PRIMARY KEY (id)
        )
        """,
        [],
    ),
    (
        "ownedcopy",
        """
        CREATE TABLE ownedcopy (
            id INTEGER NOT NULL,
            printing_id INTEGER NOT NULL,
            binder_id INTEGER,
            condition VARCHAR NOT NULL,
            finish VARCHAR NOT NULL,
            language VARCHAR NOT NULL,
            purchase_price NUMERIC,
            purchase_date DATE,
            notes VARCHAR,
            PRIMARY KEY (id),
            FOREIGN KEY(printing_id) REFERENCES printing (id),
            FOREIGN KEY(binder_id) REFERENCES binder (id)
        )
        """,
        [],
    ),
]

# Columns that older databases may lack; added in place.
_BASELINE_LEGACY_COLUMNS: dict[str, dict[str, str]] = {
    "card": {
        "latest_scryfall_id": "TEXT",
        "latest_set_code": "TEXT",
        "latest_set_name": "TEXT",
        "latest_collector_number": "TEXT",
        "latest_rarity": "TEXT",
        "latest_released_at": "TEXT",
        "latest_finishes": "TEXT",
        "filter_data": "JSON",
    },
    "printing": {
        "set_name": "TEXT",
        "released_at": "TEXT",
        "finish_options": "TEXT",
        "language": "TEXT",
        "small_image_uri": "TEXT",
        "art_crop_uri": "TEXT",
        "eur_price": "NUMERIC",
        "eur_foil_price": "NUMERIC",
        "eur_etched_price": "NUMERIC",
        "filter_data": "JSON",
    },
    "scryfallcatalogstate": {
        "price_data_version": "INTEGER NOT NULL DEFAULT 0",
        "filter_data_version": "INTEGER NOT NULL DEFAULT 0",
    },
    "ownedcopy": {
        "binder_id": "INTEGER REFERENCES binder(id)",
    },
    "binder": {
        "color": "TEXT NOT NULL DEFAULT '#5b9465'",
        "cover_printing_id": "INTEGER REFERENCES printing(id)",
    },
}

_BASELINE_INDEXES = [
    "CREATE INDEX IF NOT EXISTS ix_card_name ON card (name)",
    "CREATE INDEX IF NOT EXISTS ix_card_name_nocase ON card (name COLLATE NOCASE)",
    "CREATE INDEX IF NOT EXISTS ix_printing_card_released "
    "ON printing (card_id, released_at)",
    "CREATE INDEX IF NOT EXISTS ix_ownedcopy_binder_id ON ownedcopy (binder_id)",
]

# Trigram index for card-name substring search, kept in sync by triggers.
_BASELINE_SEARCH_TRIGGERS = [
    "CREATE TRIGGER IF NOT EXISTS card_name_search_insert "
    "AFTER INSERT ON card BEGIN "
    "INSERT INTO card_name_search(rowid, name) "
    "VALUES (new.id, new.name); END",
    "CREATE TRIGGER IF NOT EXISTS card_name_search_delete "
    "AFTER DELETE ON card BEGIN "
    "INSERT INTO card_name_search(card_name_search, rowid, name) "
    "VALUES ('delete', old.id, old.name); END",
    "CREATE TRIGGER IF NOT EXISTS card_name_search_update "
    "AFTER UPDATE OF name ON card BEGIN "
    "INSERT INTO card_name_search(card_name_search, rowid, name) "
    "VALUES ('delete', old.id, old.name); "
    "INSERT INTO card_name_search(rowid, name) "
    "VALUES (new.id, new.name); END",
]


def _baseline(connection: sqlite3.Connection) -> None:
    for table, create_table, create_indexes in _BASELINE_TABLES:
        # Like SQLModel's create_all(): an existing table keeps its indexes.
        if not _table_exists(connection, table):
            connection.execute(create_table)
            for create_index in create_indexes:
                connection.execute(create_index)

    for table, columns in _BASELINE_LEGACY_COLUMNS.items():
        existing_columns = _column_names(connection, table)
        for column, column_type in columns.items():
            if column not in existing_columns:
                connection.execute(
                    f"ALTER TABLE {table} ADD COLUMN {column} {column_type}"
                )

    for create_index in _BASELINE_INDEXES:
        connection.execute(create_index)

    search_index_exists = _table_exists(connection, "card_name_search")
    connection.execute(
        "CREATE VIRTUAL TABLE IF NOT EXISTS card_name_search USING "
        "fts5(name, content='card', content_rowid='id', tokenize='trigram')"
    )
    if not search_index_exists:
        connection.execute(
            "INSERT INTO card_name_search(card_name_search) VALUES ('rebuild')"
        )
    for create_trigger in _BASELINE_SEARCH_TRIGGERS:
        connection.execute(create_trigger)


# --- Version 2: activity log, ids that are never reused ---------------------
#
# The activity log (AP 1.3) restores deleted copies and binders under their old
# id. SQLite reuses the highest id once its row is deleted, unless the table is
# declared AUTOINCREMENT, which needs a rebuild: create the new table, copy the
# rows, drop the old one, rename (https://www.sqlite.org/lang_altertable.html).

_STABLE_ID_TABLES: list[tuple[str, str, str, list[str]]] = [
    (
        "binder",
        """
        CREATE TABLE binder_v2 (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            name VARCHAR(80) NOT NULL,
            color VARCHAR NOT NULL,
            cover_printing_id INTEGER,
            FOREIGN KEY(cover_printing_id) REFERENCES printing (id)
        )
        """,
        "id, name, color, cover_printing_id",
        ["CREATE UNIQUE INDEX ix_binder_name ON binder (name)"],
    ),
    (
        "ownedcopy",
        """
        CREATE TABLE ownedcopy_v2 (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            printing_id INTEGER NOT NULL,
            binder_id INTEGER,
            condition VARCHAR NOT NULL,
            finish VARCHAR NOT NULL,
            language VARCHAR NOT NULL,
            purchase_price NUMERIC,
            purchase_date DATE,
            notes VARCHAR,
            FOREIGN KEY(printing_id) REFERENCES printing (id),
            FOREIGN KEY(binder_id) REFERENCES binder (id)
        )
        """,
        "id, printing_id, binder_id, condition, finish, language, "
        "purchase_price, purchase_date, notes",
        ["CREATE INDEX ix_ownedcopy_binder_id ON ownedcopy (binder_id)"],
    ),
]


def _activity_log(connection: sqlite3.Connection) -> None:
    # Foreign keys are not enforced on this connection, so the referenced
    # binder table may briefly be missing.
    for table, create_table, columns, create_indexes in _STABLE_ID_TABLES:
        connection.execute(create_table)
        connection.execute(
            f"INSERT INTO {table}_v2 ({columns}) SELECT {columns} FROM {table}"
        )
        connection.execute(f"DROP TABLE {table}")
        connection.execute(f"ALTER TABLE {table}_v2 RENAME TO {table}")
        for create_index in create_indexes:
            connection.execute(create_index)

    connection.execute(
        """
        CREATE TABLE activitylog (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            created_at DATETIME NOT NULL,
            action VARCHAR NOT NULL,
            summary VARCHAR NOT NULL,
            payload JSON NOT NULL,
            undone_at DATETIME
        )
        """
    )


# --- Version 3: binders become locations -----------------------------------
#
# AP 2.1: a binder is now a storage location of type "binder"; decks and lent
# cards will be locations of other kinds. Renamed in place (SQLite updates the
# foreign key in ownedcopy); activity log entries are rewritten to the new
# names so that they can still be undone.


def _rename_location_keys(values: dict) -> dict:
    return {
        ("location_id" if key == "binder_id" else key): value
        for key, value in values.items()
    }


def _locations(connection: sqlite3.Connection) -> None:
    connection.execute("ALTER TABLE binder RENAME TO location")
    connection.execute("ALTER TABLE ownedcopy RENAME COLUMN binder_id TO location_id")
    connection.execute("DROP INDEX ix_binder_name")
    connection.execute("CREATE UNIQUE INDEX ix_location_name ON location (name)")
    connection.execute("DROP INDEX ix_ownedcopy_binder_id")
    connection.execute(
        "CREATE INDEX ix_ownedcopy_location_id ON ownedcopy (location_id)"
    )
    connection.execute(
        "ALTER TABLE location ADD COLUMN kind VARCHAR NOT NULL DEFAULT 'storage'"
    )
    connection.execute("ALTER TABLE location ADD COLUMN storage_type VARCHAR")
    connection.execute("UPDATE location SET storage_type = 'binder'")

    entries = connection.execute(
        "SELECT id, action, summary, payload FROM activitylog"
    ).fetchall()
    for entry_id, action, summary, payload in entries:
        data = json.loads(payload)
        data["deleted"] = [_rename_location_keys(row) for row in data.get("deleted", [])]
        data["updated"] = [
            {
                **change,
                "before": _rename_location_keys(change["before"]),
                "after": _rename_location_keys(change["after"]),
            }
            for change in data.get("updated", [])
        ]
        data = {key: value for key, value in data.items() if value != []}
        if "binder" in data:
            data["location"] = data.pop("binder")
        if action == "binder_delete":
            action = "location_delete"
            summary = summary.replace("Deleted the binder ", "Deleted the location ", 1)
        connection.execute(
            "UPDATE activitylog SET action = ?, summary = ?, payload = ? WHERE id = ?",
            (action, summary, json.dumps(data), entry_id),
        )


# --- Version 4: decks ---------------------------------------------------------
#
# AP 2.2: decks are locations of kind "deck" with a format and notes. A copy in
# a deck remembers the storage location it came from (home_location_id). Deck
# lists name cards, owned or not, in deck_entry, sorted into Archidekt-style
# categories. New tables use AUTOINCREMENT like the others, so undo can restore
# deleted rows under their id.


def _decks(connection: sqlite3.Connection) -> None:
    connection.execute("ALTER TABLE location ADD COLUMN format VARCHAR")
    connection.execute("ALTER TABLE location ADD COLUMN notes VARCHAR")
    connection.execute(
        "ALTER TABLE ownedcopy ADD COLUMN home_location_id INTEGER "
        "REFERENCES location (id)"
    )
    connection.execute(
        "CREATE INDEX ix_ownedcopy_home_location_id ON ownedcopy (home_location_id)"
    )
    connection.execute(
        """
        CREATE TABLE deck_entry (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            deck_id INTEGER NOT NULL,
            card_id INTEGER NOT NULL,
            printing_id INTEGER,
            quantity INTEGER NOT NULL,
            FOREIGN KEY(deck_id) REFERENCES location (id),
            FOREIGN KEY(card_id) REFERENCES card (id),
            FOREIGN KEY(printing_id) REFERENCES printing (id)
        )
        """
    )
    connection.execute("CREATE INDEX ix_deck_entry_deck_id ON deck_entry (deck_id)")
    connection.execute(
        """
        CREATE TABLE deck_category (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            deck_id INTEGER NOT NULL,
            name VARCHAR(80) NOT NULL,
            position INTEGER NOT NULL,
            counts_in_deck BOOLEAN NOT NULL,
            counts_in_price BOOLEAN NOT NULL,
            FOREIGN KEY(deck_id) REFERENCES location (id)
        )
        """
    )
    connection.execute(
        "CREATE INDEX ix_deck_category_deck_id ON deck_category (deck_id)"
    )
    connection.execute(
        """
        CREATE TABLE deck_entry_category (
            entry_id INTEGER NOT NULL,
            category_id INTEGER NOT NULL,
            is_primary BOOLEAN NOT NULL,
            PRIMARY KEY (entry_id, category_id),
            FOREIGN KEY(entry_id) REFERENCES deck_entry (id),
            FOREIGN KEY(category_id) REFERENCES deck_category (id)
        )
        """
    )
    connection.execute(
        "CREATE INDEX ix_deck_entry_category_category_id "
        "ON deck_entry_category (category_id)"
    )


# --- Version 5: lending ------------------------------------------------------
#
# AP 2.4: cards lent to someone are in a location of kind "lent", which knows
# the borrower and the date. Like a deck, it remembers each copy's home.


def _loans(connection: sqlite3.Connection) -> None:
    connection.execute("ALTER TABLE location ADD COLUMN borrower VARCHAR(80)")
    connection.execute("ALTER TABLE location ADD COLUMN lent_at DATE")


# --- Version 6: price history -------------------------------------------------
#
# AP 6.1: on each day of the catalog, the prices of the printings you own and
# the collection's value, for the value curve and the biggest movers.


def _price_history(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE price_snapshot (
            printing_id INTEGER NOT NULL,
            day DATE NOT NULL,
            eur_price NUMERIC,
            eur_foil_price NUMERIC,
            eur_etched_price NUMERIC,
            PRIMARY KEY (printing_id, day),
            FOREIGN KEY(printing_id) REFERENCES printing (id)
        )
        """
    )
    connection.execute("CREATE INDEX ix_price_snapshot_day ON price_snapshot (day)")
    connection.execute(
        """
        CREATE TABLE collection_value (
            day DATE NOT NULL,
            value NUMERIC NOT NULL,
            copies INTEGER NOT NULL,
            unpriced INTEGER NOT NULL,
            PRIMARY KEY (day)
        )
        """
    )


# --- Version 7: price alerts --------------------------------------------------
#
# AP 6.2: thresholds for a printing's price, checked with each catalog update.


def _price_alerts(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE price_alert (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
            printing_id INTEGER NOT NULL,
            finish VARCHAR NOT NULL,
            kind VARCHAR NOT NULL,
            threshold NUMERIC NOT NULL,
            reference_price NUMERIC,
            created_at DATETIME NOT NULL,
            triggered_day DATE,
            triggered_price NUMERIC,
            FOREIGN KEY(printing_id) REFERENCES printing (id)
        )
        """
    )
    connection.execute("CREATE INDEX ix_price_alert_printing_id ON price_alert (printing_id)")


# --- Version 8: trade marks ---------------------------------------------------
#
# AP 6.3: copies you marked for trade or sale, on the trade list whatever
# your decks need.


def _trade_marks(connection: sqlite3.Connection) -> None:
    connection.execute(
        "ALTER TABLE ownedcopy ADD COLUMN for_trade BOOLEAN NOT NULL DEFAULT 0"
    )


# PERFORMANCE.md, P6: finding the copies of a printing searched every copy
# (GET /printings/{id}/copies, the owned printings of a pasted list). Deck
# entries are always looked up within one deck, which deck_id indexes.


def _copy_printing_index(connection: sqlite3.Connection) -> None:
    connection.execute(
        "CREATE INDEX ix_ownedcopy_printing_id ON ownedcopy (printing_id)"
    )


# PERFORMANCE.md, P7: the catalog sync skips a printing whose line in
# Scryfall's file is the same as at the last sync, by a hash of that line.


def _catalog_line_hashes(connection: sqlite3.Connection) -> None:
    connection.execute("ALTER TABLE printing ADD COLUMN catalog_line_hash BLOB")


# --- Registry ---------------------------------------------------------------

Migration = Callable[[sqlite3.Connection], None]

# MIGRATIONS[n - 1] upgrades a database from version n - 1 to version n.
MIGRATIONS: list[Migration] = [
    _baseline,
    _activity_log,
    _locations,
    _decks,
    _loans,
    _price_history,
    _price_alerts,
    _trade_marks,
    _copy_printing_index,
    _catalog_line_hashes,
]


def backup_database(
    source: sqlite3.Connection,
    name: str,
    version: int,
    directory: Path,
    keep: int = KEEP_BACKUPS,
) -> Path:
    """Write a consistent copy of `source` and delete all but the newest `keep`."""
    directory.mkdir(parents=True, exist_ok=True)
    # Microseconds keep names unique, so sorting by name sorts by age.
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S-%f")
    target_path = directory / f"{name}-{stamp}-v{version}.db"
    if target_path.exists():
        raise FileExistsError(target_path)

    with closing(sqlite3.connect(target_path)) as target:
        source.backup(target)

    backups = sorted(directory.glob(f"{name}-*-v*.db"))
    for old_backup in backups[: max(0, len(backups) - keep)]:
        old_backup.unlink()
    return target_path


def migrate(database_path: Path, backup_directory: Path | None = None) -> Path | None:
    """Bring the database to the newest schema version.

    Returns the path of the backup written before migrating, or None when
    nothing had to be done or the database was new.
    """
    backup_directory = backup_directory or database_path.parent / "backups"
    newest = len(MIGRATIONS)

    # isolation_level=None: the sqlite3 module issues no implicit BEGIN or
    # COMMIT, so each migration's DDL runs in the explicit transaction below.
    with closing(sqlite3.connect(database_path, isolation_level=None)) as connection:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version > newest:
            raise RuntimeError(
                f"{database_path.name} has schema version {version}, but this "
                f"code only knows versions up to {newest}. Update the code, or "
                f"restore a backup from {backup_directory}."
            )
        if version == newest:
            return None

        backup_path = None
        has_tables = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table'"
        ).fetchone()
        if has_tables:
            backup_path = backup_database(
                connection, database_path.stem, version, backup_directory
            )
            logger.info("Backed up %s to %s.", database_path.name, backup_path)

        for number in range(version + 1, newest + 1):
            connection.execute("BEGIN IMMEDIATE")
            try:
                MIGRATIONS[number - 1](connection)
                connection.execute(f"PRAGMA user_version = {number}")
            except BaseException:
                if connection.in_transaction:
                    connection.execute("ROLLBACK")
                raise
            connection.execute("COMMIT")
            logger.info("Migrated %s to schema version %d.", database_path.name, number)

    return backup_path
