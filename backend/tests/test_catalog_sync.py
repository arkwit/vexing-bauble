"""The catalog sync skips the lines of Scryfall's file it has seen before
(catalog_line_hash, PERFORMANCE.md P7)."""

import asyncio
import gzip
import json
import unittest
from decimal import Decimal
from unittest.mock import patch

import httpx
from sqlmodel import select

import services.scryfall_catalog as scryfall_catalog
from models import Card, Printing, ScryfallCatalogState
from support import DatabaseTestCase

REAL_SEND = httpx.AsyncClient.send


def printing(scryfall_id: str, number: str, released_at: str, eur: str, **card) -> dict:
    return {
        "object": "card",
        "id": scryfall_id,
        "oracle_id": "oracle-bolt",
        "name": "Lightning Bolt",
        "type_line": "Instant",
        "oracle_text": "Lightning Bolt deals 3 damage to any target.",
        "set": "lea",
        "set_name": "Limited Edition Alpha",
        "collector_number": number,
        "released_at": released_at,
        "rarity": "common",
        "lang": "en",
        "finishes": ["nonfoil"],
        "image_uris": {"normal": f"https://cards.scryfall.io/{scryfall_id}.jpg"},
        "prices": {"eur": eur, "usd": None},
        "legalities": {"vintage": "legal"},
        **card,
    }


class CatalogSyncTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        status = patch.dict(scryfall_catalog._catalog_status)
        status.start()
        self.addCleanup(status.stop)
        self.written: list[list[str]] = []
        real_upsert = scryfall_catalog._upsert_catalog_batch

        def upsert(batch, line_hashes=None):
            self.written.append([card_data["id"] for card_data in batch])
            return real_upsert(batch, line_hashes)

        self.patch(scryfall_catalog, "_upsert_catalog_batch", side_effect=upsert)

        # Scryfall, offering the file and date the test set last.
        self.archive, self.updated_at = b"", ""

        def scryfall(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/bulk-data":
                return httpx.Response(200, json={"data": [{
                    "type": "default_cards", "updated_at": self.updated_at,
                    "download_uri": "https://data.example.invalid/cards.jsonl.gz"}]})
            # A stream, as the sync reads the download chunk by chunk.
            return httpx.Response(200, stream=httpx.ByteStream(self.archive))

        real_client = httpx.AsyncClient
        self.patch(httpx.AsyncClient, "send", REAL_SEND)
        self.patch(scryfall_catalog.httpx, "AsyncClient",
                   lambda **kwargs: real_client(transport=httpx.MockTransport(scryfall), **kwargs))

    def sync(self, lines: list[dict], updated_at: str) -> list[str]:
        """Runs a sync against this file; returns the printings written."""
        self.archive = gzip.compress(b"".join(json.dumps(line).encode() + b"\n" for line in lines))
        self.updated_at = updated_at
        self.written = []
        asyncio.run(scryfall_catalog.sync_scryfall_catalog())
        self.assertEqual(scryfall_catalog.get_catalog_status()["status"], "ready")
        return [scryfall_id for batch in self.written for scryfall_id in batch]

    def prices(self) -> dict[str, Decimal]:
        with self.session() as session:
            return {p.scryfall_id: p.eur_price for p in session.exec(select(Printing)).all()}

    def test_lines_seen_before_are_skipped_and_changed_ones_written(self):
        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00")
        m10 = printing("bolt-m10", "146", "2009-07-17", "0.50")

        self.assertEqual(self.sync([alpha, m10], "2026-12-01T10:00:00+00:00"), ["bolt-lea", "bolt-m10"])
        # The next day the file is the same but for one price.
        cheaper = {**m10, "prices": {"eur": "0.40", "usd": None}}
        self.assertEqual(self.sync([alpha, cheaper], "2026-12-02T10:00:00+00:00"), ["bolt-m10"])
        self.assertEqual(self.prices(), {"bolt-lea": Decimal("400"), "bolt-m10": Decimal("0.4")})
        # Nothing changed: nothing written, nothing lost.
        self.assertEqual(self.sync([alpha, cheaper], "2026-12-03T10:00:00+00:00"), [])
        self.assertEqual(self.prices(), {"bolt-lea": Decimal("400"), "bolt-m10": Decimal("0.4")})

    def test_the_card_follows_a_change_to_its_latest_printing(self):
        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00")
        m10 = printing("bolt-m10", "146", "2009-07-17", "0.50")
        self.sync([alpha, m10], "2026-12-01T10:00:00+00:00")

        # A new rank reaches every printing of the card; the card takes the
        # latest printing's.
        ranked = [{**line, "edhrec_rank": 12} for line in (alpha, m10)]
        self.assertEqual(self.sync(ranked, "2026-12-02T10:00:00+00:00"), ["bolt-lea", "bolt-m10"])
        with self.session() as session:
            card = session.exec(select(Card)).one()
            self.assertEqual((card.latest_scryfall_id, card.filter_data["edhrec_rank"]), ("bolt-m10", 12))

    def test_an_older_printing_found_later_joins_the_card_without_changing_it(self):
        m10 = printing("bolt-m10", "146", "2009-07-17", "0.50", edhrec_rank=12)
        self.sync([m10], "2026-12-01T10:00:00+00:00")

        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00", edhrec_rank=99)
        self.assertEqual(self.sync([alpha, m10], "2026-12-02T10:00:00+00:00"), ["bolt-lea"])
        with self.session() as session:
            card = session.exec(select(Card)).one()
            self.assertEqual((card.latest_scryfall_id, card.filter_data["edhrec_rank"]), ("bolt-m10", 12))
            self.assertEqual(
                {p.scryfall_id: p.card_id for p in session.exec(select(Printing)).all()},
                {"bolt-m10": card.id, "bolt-lea": card.id},
            )

    def test_a_raised_data_version_writes_every_line_again(self):
        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00")
        self.sync([alpha], "2026-12-01T10:00:00+00:00")
        # As after an update whose sync takes more from each card.
        with self.session() as session:
            session.get(ScryfallCatalogState, 1).filter_data_version = scryfall_catalog.FILTER_DATA_VERSION - 1
            session.commit()

        self.assertEqual(self.sync([alpha], "2026-12-02T10:00:00+00:00"), ["bolt-lea"])

    def test_a_printing_keeps_its_cardmarket_id(self):
        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00", cardmarket_id=7316)
        self.sync([alpha], "2026-12-01T10:00:00+00:00")
        with self.session() as session:
            self.assertEqual(session.exec(select(Printing)).one().filter_data["cardmarket_id"], 7316)

    def test_lines_without_an_oracle_id_are_left_out(self):
        reversible = {**printing("reversible", "1", "2023-01-01", "1.00"), "oracle_id": None}
        alpha = printing("bolt-lea", "161", "1993-08-05", "400.00")

        self.assertEqual(self.sync([reversible, alpha], "2026-12-01T10:00:00+00:00"), ["bolt-lea"])
        self.assertEqual(scryfall_catalog.get_catalog_status()["printings_processed"], 2)


if __name__ == "__main__":
    unittest.main()
