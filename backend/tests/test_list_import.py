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
