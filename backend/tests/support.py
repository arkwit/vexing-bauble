"""Shared fixtures for backend tests.

DatabaseTestCase gives every test an empty, migrated database in a temporary
directory; ApiTestCase adds a FastAPI TestClient on top. Neither touches the
real collection or the network: Scryfall requests fail loudly, and the catalog
download on startup is switched off.
"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine

import database
import main
import services.scryfall_catalog as scryfall_catalog


class DatabaseTestCase(unittest.TestCase):
    def setUp(self):
        super().setUp()
        # ignore_cleanup_errors: on Windows a file SQLite still holds open
        # cannot be deleted; that must not turn a passing test into an error.
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.database_path = Path(directory.name) / "collection.db"

        self.engine = create_engine(
            f"sqlite:///{self.database_path}",
            connect_args={"check_same_thread": False},
        )
        self.addCleanup(self.engine.dispose)

        # scryfall_catalog imported the engine by name, so it is patched too.
        self.patch(database, "engine", self.engine)
        self.patch(scryfall_catalog, "engine", self.engine)
        self.patch(
            httpx.AsyncClient,
            "send",
            side_effect=AssertionError("Tests must not call Scryfall."),
        )

        database.create_db_and_tables()

    def patch(self, target, attribute: str, *args, **kwargs):
        """patch.object() for the duration of the test."""
        patcher = patch.object(target, attribute, *args, **kwargs)
        mock = patcher.start()
        self.addCleanup(patcher.stop)
        return mock

    def session(self) -> Session:
        return Session(self.engine)


class ApiTestCase(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        # No catalog download on startup, and no sync task or catalog status
        # leaking from one test into the next.
        self.patch(main, "initialize_catalog_status", return_value=False)
        self.patch(main, "catalog_sync_task", None)
        status = patch.dict(scryfall_catalog._catalog_status)
        status.start()
        self.addCleanup(status.stop)

        self.client = TestClient(main.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
