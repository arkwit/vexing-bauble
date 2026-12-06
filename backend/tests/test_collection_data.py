"""GET /collection: its shape, its slimmed filter_data and the answer kept in
memory (collection_data.py).

The frontend's app/collection-data.test.ts checks that the slimmed sample in
fixtures/ finds the same cards as the full one. After a change to the
slimming, run the tests once with UPDATE_SAMPLE=1 in the environment to write
the new slimmed sample (PowerShell: $env:UPDATE_SAMPLE=1; npm test -- backend).
"""

import json
import os
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from pydantic import TypeAdapter

import collection_data
import database
from models import Card, OwnedCopy, Printing
from schemas import CardCollectionRead
from support import ApiTestCase

FIXTURES = Path(__file__).resolve().parent / "fixtures"
SAMPLE = FIXTURES / "collection-sample.json"
SLIM_SAMPLE = FIXTURES / "collection-sample-slim.json"

LEGALITIES = {"standard": "not_legal", "commander": "legal", "vintage": "restricted", "legacy": "banned"}
CARD_DATA = {
    "colors": ["R"],
    "cmc": 1.0,
    "reserved": False,
    "game_changer": True,
    "legalities": LEGALITIES,
    "edhrec_rank": 5,
}
PRINTING_DATA = {
    "artist": "Christopher Rush",
    "artist_ids": ["a1"],
    "set": "lea",
    "set_name": "Limited Edition Alpha",
    "collector_number": "161",
    "rarity": "common",
    "finishes": ["nonfoil"],
    "full_art": False,
    "reprint": True,
    "prices": {"usd": "500.00", "usd_foil": None, "eur": "450.00", "eur_foil": None, "tix": "0.03"},
    "cardmarket_id": 7316,
}


def slim_sample(cards: list[dict]) -> list[dict]:
    return [
        {
            **card,
            "filter_data": collection_data.slim_card_filter_data(card["filter_data"]),
            "printings": [
                {
                    **printing,
                    "filter_data": collection_data.slim_printing_filter_data(
                        printing["filter_data"]
                    ),
                }
                for printing in card["printings"]
            ],
        }
        for card in cards
    ]


def write_sample(path: Path, cards: list[dict]) -> None:
    # One card per line: small, and a diff shows which card changed.
    lines = ",\n".join(json.dumps(card, ensure_ascii=False) for card in cards)
    path.write_text(f"[\n{lines}\n]\n", encoding="utf-8", newline="\n")


class SlimFilterDataTests(unittest.TestCase):
    def test_legalities_are_grouped_by_status(self):
        slim = collection_data.slim_card_filter_data(CARD_DATA)

        self.assertEqual(
            slim["legalities"],
            {
                "not_legal": ["standard"],
                "legal": ["commander"],
                "restricted": ["vintage"],
                "banned": ["legacy"],
            },
        )

    def test_false_flags_are_left_out_and_true_ones_kept(self):
        card = collection_data.slim_card_filter_data(CARD_DATA)
        printing = collection_data.slim_printing_filter_data(PRINTING_DATA)

        self.assertNotIn("reserved", card)
        self.assertIs(card["game_changer"], True)
        self.assertNotIn("full_art", printing)
        self.assertIs(printing["reprint"], True)

    def test_copies_of_the_printings_columns_and_unread_fields_are_left_out(self):
        printing = collection_data.slim_printing_filter_data(PRINTING_DATA)

        self.assertEqual(
            printing,
            {
                "artist": "Christopher Rush",
                "finishes": ["nonfoil"],
                "reprint": True,
                "prices": {"usd": "500.00", "eur": "450.00"},
                # The trade list's TCG PowerTools export reads it.
                "cardmarket_id": 7316,
            },
        )

    def test_the_rest_stays_as_it_is(self):
        card = collection_data.slim_card_filter_data(CARD_DATA)

        self.assertEqual(
            (card["colors"], card["cmc"], card["edhrec_rank"]), (["R"], 1.0, 5)
        )
        self.assertIsNone(collection_data.slim_card_filter_data(None))
        self.assertEqual(collection_data.slim_printing_filter_data({}), {})

    def test_the_frontends_sample_is_slimmed_as_here(self):
        slim = slim_sample(json.loads(SAMPLE.read_text(encoding="utf-8")))
        if os.environ.get("UPDATE_SAMPLE") == "1":
            write_sample(SLIM_SAMPLE, slim)

        self.assertEqual(
            json.loads(SLIM_SAMPLE.read_text(encoding="utf-8")),
            slim,
            "Run the tests once with UPDATE_SAMPLE=1 (see above).",
        )


class CollectionTests(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            bolt = Card(oracle_id="o-bolt", name="Lightning Bolt", filter_data=CARD_DATA)
            bears = Card(oracle_id="o-bears", name="Grizzly Bears", type_line="Creature — Bear")
            session.add_all([bolt, bears])
            session.flush()
            self.bolt, self.bears = bolt.id, bears.id
            session.add_all(
                [
                    Printing(
                        id=1,
                        card_id=bolt.id,
                        scryfall_id="bolt-m10",
                        set_code="m10",
                        collector_number="146",
                        eur_price=Decimal("0.36"),
                    ),
                    Printing(
                        id=2,
                        card_id=bolt.id,
                        scryfall_id="bolt-lea",
                        set_code="lea",
                        collector_number="161",
                        set_name="Limited Edition Alpha",
                        rarity="common",
                        filter_data=PRINTING_DATA,
                    ),
                    Printing(id=3, card_id=bears.id, scryfall_id="bears", set_code="10e", collector_number="268"),
                    # Not owned: not in the collection.
                    Printing(id=4, card_id=bears.id, scryfall_id="bears-2", set_code="m19", collector_number="1"),
                ]
            )
            session.add_all(
                [
                    OwnedCopy(printing_id=1, condition="Near Mint", finish="Nonfoil", language="English"),
                    OwnedCopy(
                        printing_id=2,
                        condition="Played",
                        finish="Nonfoil",
                        language="German",
                        purchase_price=Decimal("450.5"),
                        purchase_date=date(2026, 11, 20),
                        notes="From the binder",
                    ),
                    OwnedCopy(printing_id=3, condition="Near Mint", finish="Foil", language="English"),
                    OwnedCopy(printing_id=1, condition="Near Mint", finish="Foil", language="English"),
                ]
            )
            session.commit()

    def collection(self) -> list[dict]:
        response = self.client.get("/collection")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["content-type"], "application/json")
        return response.json()

    def test_the_answer_has_the_shape_of_the_response_model(self):
        collection = self.collection()

        # Validating and writing it again changes nothing: the fields, their
        # order and how decimals and dates are written are FastAPI's.
        adapter = TypeAdapter(list[CardCollectionRead])
        self.assertEqual(
            adapter.dump_python(adapter.validate_python(collection), mode="json"),
            collection,
        )
        copy = collection[1]["printings"][0]["copies"][0]
        self.assertEqual(
            (copy["purchase_price"], copy["purchase_date"], copy["notes"], copy["language"]),
            ("450.5000000000", "2026-11-20", "From the binder", "German"),
        )

    def test_cards_come_by_name_with_their_owned_printings_by_set_and_number(self):
        collection = self.collection()

        self.assertEqual([card["name"] for card in collection], ["Grizzly Bears", "Lightning Bolt"])
        bolt = collection[1]
        self.assertEqual([printing["set_code"] for printing in bolt["printings"]], ["lea", "m10"])
        self.assertEqual(
            [len(printing["copies"]) for printing in bolt["printings"]], [1, 2]
        )
        self.assertEqual(bolt["printings"][1]["eur_price"], "0.3600000000")

    def test_filter_data_comes_slimmed(self):
        bolt = self.collection()[1]

        self.assertEqual(bolt["filter_data"], collection_data.slim_card_filter_data(CARD_DATA))
        self.assertEqual(
            bolt["printings"][0]["filter_data"],
            collection_data.slim_printing_filter_data(PRINTING_DATA),
        )
        self.assertIsNone(bolt["printings"][1]["filter_data"])

    def test_the_answer_is_kept_until_the_database_changes(self):
        first = self.collection()
        with patch.object(
            collection_data, "build_collection_json", wraps=collection_data.build_collection_json
        ) as build:
            self.assertEqual(self.collection(), first)
            build.assert_not_called()

            # A change through the API, then one from elsewhere (the catalog
            # sync writes through its own session).
            copy_id = first[0]["printings"][0]["copies"][0]["id"]
            self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "for_trade": True})
            self.assertTrue(self.collection()[0]["printings"][0]["copies"][0]["for_trade"])
            with self.session() as session:
                session.get(Printing, 3).eur_price = Decimal("0.1")
                session.commit()
            self.assertEqual(self.collection()[0]["printings"][0]["eur_price"], "0.1000000000")
            self.assertEqual(build.call_count, 2)

    def test_the_version_changes_with_the_data_only(self):
        def version() -> str:
            return self.client.get("/collection/version").json()["version"]

        shown = self.client.get("/collection").headers["x-collection-version"]
        self.assertEqual(version(), shown)
        self.client.get("/copies")
        self.assertEqual(version(), shown)

        self.client.put("/copies/bulk", json={"copy_ids": [1], "for_trade": True})
        changed = version()
        self.assertNotEqual(changed, shown)
        self.assertEqual(self.client.get("/collection").headers["x-collection-version"], changed)

    def test_the_locations_tell_the_data_version_too(self):
        # The frontend loads them next to the collection and keeps the older
        # version of the two (getCollectionState in app/actions.ts).
        def shown(path: str) -> str:
            return self.client.get(path).headers["x-collection-version"]

        version = self.client.get("/collection/version").json()["version"]
        self.assertEqual(shown("/locations"), version)
        self.client.post("/locations", json={"name": "Binder Rot", "color": "#aa3333"})
        self.assertNotEqual(shown("/locations"), version)
        self.assertEqual(shown("/locations"), shown("/collection"))

    def test_reading_does_not_change_the_data_version(self):
        version = database.data_version()
        self.collection()
        self.client.get("/copies")
        self.assertEqual(database.data_version(), version)

        with self.session() as session:
            session.add(OwnedCopy(printing_id=3, condition="Near Mint", finish="Nonfoil", language="English"))
            session.commit()
        self.assertGreater(database.data_version(), version)

