"""Shared fixtures for backend tests.

DatabaseTestCase gives every test an empty, migrated database in a temporary
directory; ApiTestCase adds a FastAPI TestClient on top, and checks after every
request that changes something that copies are still where the rules of
locations.py allow. Neither touches the real collection or the network:
Scryfall requests fail loudly, and the catalog download on startup is switched
off.
"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine, select

import database
import main
import services.scryfall_catalog as scryfall_catalog
from models import Location, OwnedCopy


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

        # TestClient.get(), .post() etc. all go through request().
        send = self.client.request

        def checked(method: str, url, *args, **kwargs):
            response = send(method, url, *args, **kwargs)
            if method.upper() != "GET":
                self.assert_copies_placed(f"{method.upper()} {url}")
            return response

        self.client.request = checked

    def assert_copies_placed(self, after: str) -> None:
        """Every copy's location and home exist, homes are storage locations,
        and only copies in a deck or on loan have one."""
        with self.session() as session:
            kinds = dict(session.exec(select(Location.id, Location.kind)).all())
            for copy in session.exec(select(OwnedCopy)).all():
                where = f"After {after}, copy {copy.id}"
                if copy.location_id is not None:
                    self.assertIn(copy.location_id, kinds, f"{where} is in a deleted location.")
                if copy.home_location_id is None:
                    continue
                self.assertEqual(
                    kinds.get(copy.home_location_id),
                    "storage",
                    f"{where} calls location {copy.home_location_id} home.",
                )
                self.assertIn(
                    kinds.get(copy.location_id),
                    ("deck", "lent"),
                    f"{where} has a home but is in storage or nowhere.",
                )
