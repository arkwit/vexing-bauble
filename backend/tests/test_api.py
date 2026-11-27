import unittest
from unittest.mock import AsyncMock

from sqlmodel import select

import main
from models import Card, OwnedCopy, Printing
from services.scryfall_catalog import oracle_identity
from support import ApiTestCase

# A reversible card as Scryfall returns it: the Oracle ID sits on the faces.
REVERSIBLE_CARD = {
    "object": "card",
    "id": "9cf54062-7b5b-4e46-ae1e-fab7e419a9fa",
    "layout": "reversible_card",
    "name": "Scavenger Regent // Scavenger Regent",
    "set": "tdm",
    "set_name": "Tarkir: Dragonstorm",
    "collector_number": "379",
    "rarity": "rare",
    "lang": "en",
    "finishes": ["nonfoil", "foil"],
    "prices": {"eur": "1.50", "eur_foil": "2.00"},
    "card_faces": [
        {
            "object": "card_face",
            "name": "Scavenger Regent",
            "oracle_id": "7e97a242-0000-0000-0000-000000000000",
            "mana_cost": "{3}{B}",
            "type_line": "Creature — Dragon",
            "image_uris": {"normal": "https://cards.scryfall.io/normal/a.jpg"},
        },
        {
            "object": "card_face",
            "name": "Scavenger Regent",
            "oracle_id": "7e97a242-0000-0000-0000-000000000000",
            "mana_cost": "{3}{B}",
            "type_line": "Creature — Dragon",
        },
    ],
}


def import_request(
    scryfall_id: str, quantity: int = 1, expected_collection: dict | None = None
) -> dict:
    return {
        "expected_collection": expected_collection,
        "printings": [
            {
                "scryfall_id": scryfall_id,
                "copies": [
                    {
                        "quantity": quantity,
                        "condition": "Near Mint",
                        "finish": "Nonfoil",
                    }
                ],
            }
        ]
    }


class OracleIdentityTests(unittest.TestCase):
    def test_top_level_oracle_id_wins(self):
        card = {"oracle_id": "top", "card_faces": [{"oracle_id": "face"}]}
        self.assertIs(oracle_identity(card), card)

    def test_reversible_card_uses_first_face_with_oracle_id(self):
        self.assertIs(
            oracle_identity(REVERSIBLE_CARD), REVERSIBLE_CARD["card_faces"][0]
        )

    def test_card_without_any_oracle_id(self):
        self.assertIsNone(oracle_identity({"card_faces": [{"name": "Token"}]}))


class CatalogSyncEndpointTests(ApiTestCase):
    def test_retry_starts_the_sync_task(self):
        # Regression: the endpoint ran in the threadpool, where
        # asyncio.create_task() failed with HTTP 500.
        sync = self.patch(main, "sync_scryfall_catalog", new_callable=AsyncMock)

        response = self.client.post("/scryfall/catalog/sync")

        self.assertEqual(response.status_code, 202)
        sync.assert_called_once()


class LocationApiTests(ApiTestCase):
    def test_duplicate_names_are_rejected_beyond_ascii(self):
        created = self.client.post("/locations", json={"name": "Übersicht"})
        duplicate = self.client.post("/locations", json={"name": "übersicht"})

        self.assertEqual(created.status_code, 201)
        self.assertEqual(duplicate.status_code, 409)


class ManaBoxImportTests(ApiTestCase):
    def add_local_printing(self, scryfall_id: str) -> None:
        with self.session() as session:
            card = Card(oracle_id="local-oracle", name="Local Card")
            session.add(card)
            session.flush()
            session.add(
                Printing(
                    card_id=card.id,
                    scryfall_id=scryfall_id,
                    set_code="tst",
                    collector_number="1",
                )
            )
            session.commit()

    def test_printings_in_the_local_catalog_need_no_scryfall_request(self):
        # The fixture fails every Scryfall request, so this also proves that
        # nothing was fetched.
        self.add_local_printing("local-id")

        response = self.client.post(
            "/collection/import", json=import_request("local-id", quantity=3)
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["copies"], 3)
        with self.session() as session:
            self.assertEqual(len(session.exec(select(OwnedCopy)).all()), 3)

    def test_import_planned_against_the_current_collection_goes_through(self):
        self.add_local_printing("local-id")
        first = self.client.post(
            "/collection/import",
            json=import_request("local-id", 2, {"copies": 0, "max_copy_id": None}),
        )
        self.assertEqual(first.status_code, 200, first.text)

        second = self.client.post(
            "/collection/import",
            json=import_request("local-id", 1, {"copies": 2, "max_copy_id": 2}),
        )

        self.assertEqual(second.status_code, 200, second.text)
        with self.session() as session:
            self.assertEqual(len(session.exec(select(OwnedCopy)).all()), 3)

    def test_import_planned_against_an_outdated_collection_is_refused(self):
        # E.g. the first attempt went through but its response got lost, and
        # the retry still carries the plan made before it.
        self.add_local_printing("local-id")
        stale = import_request("local-id", 2, {"copies": 0, "max_copy_id": None})
        self.assertEqual(self.client.post("/collection/import", json=stale).status_code, 200)

        retry = self.client.post("/collection/import", json=stale)

        self.assertEqual(retry.status_code, 409, retry.text)
        with self.session() as session:
            self.assertEqual(len(session.exec(select(OwnedCopy)).all()), 2)

    def test_reversible_card_is_imported(self):
        self.patch(
            main,
            "get_cards_by_ids",
            new_callable=AsyncMock,
            return_value=([REVERSIBLE_CARD], []),
        )

        response = self.client.post(
            "/collection/import", json=import_request(REVERSIBLE_CARD["id"])
        )

        self.assertEqual(response.status_code, 200, response.text)
        with self.session() as session:
            card = session.exec(select(Card)).one()
            self.assertEqual(card.oracle_id, "7e97a242-0000-0000-0000-000000000000")
            self.assertEqual(card.name, "Scavenger Regent")
            printing = session.exec(select(Printing)).one()
            self.assertEqual(printing.set_code, "tdm")


if __name__ == "__main__":
    unittest.main()
