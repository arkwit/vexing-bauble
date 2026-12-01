"""Adding copies from a pasted list (AP 7.1): strict lookup and the import."""

import unittest
from decimal import Decimal

import services.scryfall_catalog as scryfall_catalog
from models import OwnedCopy, Printing
from sqlmodel import select
from test_decks import DeckTestCase


class StrictResolveTests(DeckTestCase):
    def setUp(self):
        super().setUp()
        # support.ApiTestCase restores the status after each test.
        scryfall_catalog._catalog_status["status"] = "ready"
        with self.session() as session:
            # A second Lightning Bolt in M10, e.g. a showcase variant.
            session.add(Printing(id=4, card_id=self.bolt, scryfall_id="bolt-m10-showcase",
                                 set_code="m10", collector_number="300",
                                 finish_options="nonfoil,foil", eur_price=Decimal("2.50"),
                                 set_name="Magic 2010"))
            session.commit()
        # A copy you own: the non-strict lookup would pick its printing.
        self.client.post("/printings/1/copies", json={
            "printing_id": 1, "condition": "Near Mint", "finish": "Nonfoil", "language": "English"})

    def resolve(self, *lines: dict, strict: bool = True) -> list[dict]:
        response = self.client.post("/cards/resolve", json={"lines": list(lines), "strict": strict})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_only_the_printing_a_line_names(self):
        bolt = {"name": "Lightning Bolt"}

        def printing(result):
            found = result["printing"]
            return (found and (found["set_code"], found["collector_number"]),
                    result["printing_source"], result["listed_printing_missing"],
                    result["listed_printing_ambiguous"])

        results = self.resolve(
            {**bolt, "set_code": "M10", "collector_number": "300"},
            {**bolt, "set_code": "lea"},
            # Two Bolts in M10 and no number: which one is not guessed.
            {**bolt, "set_code": "m10"},
            {**bolt, "set_code": "m10", "collector_number": "999"},
            {**bolt, "set_code": "xyz"},
            # No set at all: neither the owned nor the latest printing.
            bolt,
        )

        self.assertEqual([printing(result) for result in results], [
            (("m10", "300"), "listed", False, False),
            (("lea", "161"), "listed", False, False),
            (None, None, False, True),
            (None, None, True, False),
            (None, None, True, False),
            (None, None, False, False),
        ])
        # The card is found either way.
        self.assertTrue(all(result["card"]["name"] == "Lightning Bolt" for result in results))

    def test_the_printing_carries_what_adding_copies_needs(self):
        [result] = self.resolve({"name": "Lightning Bolt", "set_code": "m10",
                                 "collector_number": "300"})

        printing = result["printing"]
        self.assertEqual(printing["finishes"], ["nonfoil", "foil"])
        self.assertEqual(printing["set_name"], "Magic 2010")
        self.assertEqual(Decimal(printing["eur_price"]), Decimal("2.50"))

    def test_without_strict_the_lookup_is_unchanged(self):
        [result] = self.resolve({"name": "Lightning Bolt"}, strict=False)

        self.assertEqual((result["printing"]["set_code"], result["printing_source"]),
                         ("lea", "owned"))


class AddFromListTests(DeckTestCase):
    def test_copies_from_a_list_go_to_the_location_and_can_be_undone(self):
        response = self.client.post("/collection/import", json={
            "source": "list",
            "printings": [{"scryfall_id": "bolt-m10", "copies": [
                {"condition": "Near Mint", "finish": "Nonfoil", "language": "German",
                 "location_id": self.box, "purchase_price": "1.50",
                 "purchase_date": "2026-12-01", "quantity": 2},
            ]}],
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["message"], "Added 2 copies from the list.")

        with self.session() as session:
            copies = session.exec(select(OwnedCopy)).all()
        self.assertEqual(
            [(copy.printing_id, copy.location_id, copy.language, copy.purchase_price)
             for copy in copies],
            [(2, self.box, "German", Decimal("1.50"))] * 2,
        )

        [entry] = self.client.get("/activity").json()
        self.assertEqual(entry["summary"], "Added 2 copies from a list: Lightning Bolt")
        undone = self.client.post(f"/activity/{entry['id']}/undo")
        self.assertEqual(undone.status_code, 200, undone.text)
        with self.session() as session:
            self.assertEqual(session.exec(select(OwnedCopy)).all(), [])

    def test_a_manabox_import_still_says_so(self):
        response = self.client.post("/collection/import", json={
            "printings": [{"scryfall_id": "bolt-m10", "copies": [
                {"condition": "Near Mint", "finish": "Nonfoil", "language": "English"},
            ]}],
        })
        self.assertEqual(response.status_code, 200, response.text)

        [entry] = self.client.get("/activity").json()
        self.assertEqual(entry["summary"], "Imported Lightning Bolt (M10 #146) from ManaBox")


if __name__ == "__main__":
    unittest.main()


class DeckFromListTests(DeckTestCase):
    def create(self, status: int = 201, **body) -> dict:
        request = {
            "name": "Precon",
            "format": "Commander",
            "home_location_id": self.box,
            "categories": [{"name": "Commander", "counts_in_deck": True, "counts_in_price": True}],
            "entries": [
                {"card_id": self.bolt, "printing_id": 2, "quantity": 1, "categories": ["Commander"]},
                {"card_id": self.counter, "printing_id": 3, "quantity": 2},
                # Listed, but no copy bought: a basic land or a maybeboard card.
                {"card_id": self.bolt, "printing_id": None, "quantity": 3,
                 "categories": ["Maybeboard"], "match_any_printing": True},
            ],
            "copies": [
                {"printing_id": 2, "condition": "Near Mint", "finish": "Foil",
                 "language": "German", "purchase_price": "5.00", "quantity": 1},
                {"printing_id": 3, "condition": "Lightly Played", "finish": "Nonfoil",
                 "language": "German", "quantity": 2},
            ],
            **body,
        }
        response = self.client.post("/decks/from-list", json=request)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def copies(self) -> list[tuple]:
        with self.session() as session:
            return [
                (copy.printing_id, copy.location_id, copy.home_location_id, copy.finish,
                 copy.language, copy.condition, copy.purchase_price)
                for copy in session.exec(select(OwnedCopy).order_by(OwnedCopy.id)).all()
            ]

    def test_the_deck_gets_the_list_and_the_copies(self):
        result = self.create()

        deck = result["deck"]
        self.assertEqual(result["message"],
                         "Created the deck Precon from a list of 6 cards, with 3 copies in it")
        self.assertEqual((deck["name"], deck["format"]), ("Precon", "Commander"))
        names = {category["id"]: category["name"] for category in deck["categories"]}
        self.assertEqual(
            sorted((entry["card_name"], entry["quantity"],
                    [names[item["category_id"]] for item in entry["categories"]])
                   for entry in deck["entries"]),
            [("Counterspell", 2, []), ("Lightning Bolt", 1, ["Commander"]),
             ("Lightning Bolt", 3, ["Maybeboard"])],
        )
        self.assertEqual(self.copies(), [
            (2, deck["id"], self.box, "Foil", "German", "Near Mint", Decimal("5.00")),
            (3, deck["id"], self.box, "Nonfoil", "German", "Lightly Played", None),
            (3, deck["id"], self.box, "Nonfoil", "German", "Lightly Played", None),
        ])

    def test_undo_removes_the_deck_its_list_and_the_copies(self):
        deck_id = self.create()["deck"]["id"]

        [entry] = self.client.get("/activity").json()
        self.assertEqual(entry["undo_effect"],
                         "Deletes the 3 copies it created and removes the deck Precon with its list.")
        response = self.client.post(f"/activity/{entry['id']}/undo")
        self.assertEqual(response.status_code, 200, response.text)

        self.assertEqual(self.copies(), [])
        self.assertEqual(self.client.get(f"/decks/{deck_id}").status_code, 404)
        self.assertNotIn("Precon", [location["name"] for location in self.client.get("/locations").json()])

    def test_undo_waits_for_later_changes_to_the_deck(self):
        deck_id = self.create()["deck"]["id"]
        # Another copy moved into the deck later.
        copy = self.client.post("/printings/1/copies", json={
            "printing_id": 1, "condition": "Near Mint", "finish": "Nonfoil", "language": "English"})
        self.client.put(f"/copies/{copy.json()['id']}", json={
            "condition": "Near Mint", "finish": "Nonfoil", "language": "English",
            "location_id": deck_id})

        created = [e for e in self.client.get("/activity").json() if e["action"] == "deck_from_list"][0]
        self.assertIn("first", created["blocked_by"])
        self.assertEqual(self.client.post(f"/activity/{created['id']}/undo").status_code, 409)

    def test_nothing_is_created_for_a_taken_name_or_a_wrong_home(self):
        self.create(status=409, name="box")
        self.create(status=422, home_location_id=self.deck)
        self.create(status=404, copies=[{"printing_id": 999, "condition": "Near Mint",
                                         "finish": "Nonfoil", "language": "German"}])

        self.assertEqual(self.copies(), [])
        self.assertEqual(sorted(location["name"] for location in self.client.get("/locations").json()),
                         ["Box", "Izzet"])
