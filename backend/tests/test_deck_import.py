import unittest

from models import Card, Printing
from test_decks import DeckTestCase


class ResolveTests(DeckTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            # The art card comes first, so that only the ranking keeps it out.
            art = Card(oracle_id="oracle-delver-art", name="Delver of Secrets // Delver of Secrets",
                       type_line="Card // Card")
            delver = Card(oracle_id="oracle-delver", name="Delver of Secrets // Insectile Aberration",
                          type_line="Creature — Human Wizard // Creature — Human Insect")
            token = Card(oracle_id="oracle-elemental", name="Elemental",
                         type_line="Token Creature — Elemental")
            vault = Card(oracle_id="oracle-vault", name="Lim-Dûl's Vault", type_line="Instant")
            fire = Card(oracle_id="oracle-fire", name="Fire // Ice", type_line="Instant // Instant")
            session.add_all([art, delver, token, vault, fire])
            session.flush()
            self.delver = delver.id
            bolt = session.get(Card, self.bolt)
            bolt.latest_scryfall_id = "bolt-m10"
            session.add(bolt)
            session.commit()

    def resolve(self, *lines: dict) -> list[dict]:
        response = self.client.post("/cards/resolve", json={"lines": list(lines)})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_names_as_lists_write_them(self):
        results = self.resolve(
            {"name": "lightning bolt"},
            {"name": "Delver of Secrets"},
            {"name": "Fire/Ice"},
            {"name": "Lim-Dul's Vault"},
            {"name": "Elemental"},
            {"name": "Nonexistent Card"},
        )

        self.assertEqual(
            [result["card"] and result["card"]["name"] for result in results],
            ["Lightning Bolt", "Delver of Secrets // Insectile Aberration", "Fire // Ice",
             "Lim-Dûl's Vault", "Elemental", None],
        )

    def test_the_printing_as_listed_owned_or_latest(self):
        bolt = {"name": "Lightning Bolt"}

        def printing(result):
            found = result["printing"]
            return (found and found["set_code"], result["printing_source"],
                    result["listed_printing_missing"])

        self.assertEqual(printing(self.resolve({**bolt, "set_code": "LEA", "collector_number": "161"})[0]),
                         ("lea", "listed", False))
        self.assertEqual(printing(self.resolve({**bolt, "set_code": "m10"})[0]),
                         ("m10", "listed", False))
        self.assertEqual(printing(self.resolve(bolt)[0]), ("m10", "latest", False))
        self.assertEqual(printing(self.resolve({**bolt, "set_code": "xyz"})[0]),
                         ("m10", "latest", True))

        self.client.post("/printings/1/copies", json={
            "printing_id": 1, "condition": "Near Mint", "finish": "Nonfoil", "language": "English"})
        self.assertEqual(printing(self.resolve(bolt)[0]), ("lea", "owned", False))


class ImportTests(DeckTestCase):
    def import_list(self, entries: list[dict], status: int = 200, **body) -> dict:
        response = self.client.post(
            f"/decks/{self.deck}/import", json={"entries": entries, **body}
        )
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def rows(self) -> list[tuple]:
        view = self.deck_view()
        names = {category["id"]: category["name"] for category in view["categories"]}
        return [
            (entry["card_name"], entry["set_code"], entry["quantity"],
             [names[item["category_id"]] + ("*" if item["is_primary"] else "")
              for item in entry["categories"]])
            for entry in view["entries"]
        ]

    def activity(self) -> list[dict]:
        return self.client.get("/activity").json()

    def test_a_list_with_categories_becomes_the_deck_list(self):
        result = self.import_list([
            {"card_id": self.bolt, "printing_id": 1, "quantity": 4, "categories": ["Removal", "Burn"]},
            {"card_id": self.counter, "quantity": 2, "categories": ["sideboard"]},
            {"card_id": self.bolt, "printing_id": 1, "quantity": 1, "categories": ["removal"]},
        ])

        self.assertEqual(result["message"], "Imported 7 cards as the deck list of Izzet")
        self.assertEqual(self.rows(), [
            ("Counterspell", None, 2, ["sideboard*"]),
            ("Lightning Bolt", "lea", 5, ["Removal*", "Burn"]),
        ])
        self.assertEqual(
            [(c["name"], c["position"], c["counts_in_deck"], c["counts_in_price"])
             for c in self.deck_view()["categories"]],
            [("Removal", 0, True, True), ("Burn", 1, True, True), ("sideboard", 2, False, False)],
        )
        [entry] = [e for e in self.activity() if e["action"] == "deck_import"]
        self.assertEqual(
            entry["undo_effect"],
            "Puts the deck list of Izzet back as it was before (0 cards), dropping any "
            "later edits to it.",
        )

        self.assertEqual(self.client.post(f"/activity/{entry['id']}/undo").status_code, 200)
        self.assertEqual(self.rows(), [])
        self.assertEqual(self.deck_view()["categories"], [])

    def test_the_same_card_in_deck_and_sideboard_stays_apart(self):
        self.import_list([
            {"card_id": self.bolt, "printing_id": 1, "quantity": 4},
            {"card_id": self.bolt, "printing_id": 1, "quantity": 2, "categories": ["Sideboard"]},
            {"card_id": self.bolt, "printing_id": 1, "quantity": 1, "categories": ["Sideboard", "Burn"]},
        ])
        self.import_list([{"card_id": self.bolt, "printing_id": 1, "quantity": 1}])

        self.assertEqual(self.rows(), [
            ("Lightning Bolt", "lea", 5, []),
            ("Lightning Bolt", "lea", 3, ["Sideboard*", "Burn"]),
        ])

    def test_adding_merges_and_replacing_replaces_both_undone_in_turn(self):
        burn = self.category("Burn")
        self.add_entry(printing_id=1, quantity=2, categories=[{"category_id": burn}])
        start = self.deck_view()

        added = self.import_list([{"card_id": self.bolt, "printing_id": 1, "quantity": 1,
                                   "categories": ["burn", "Removal"]}])
        after_adding = self.deck_view()
        replaced = self.import_list([{"card_id": self.counter, "quantity": 1}], replace=True)

        self.assertEqual(added["message"], "Added 1 card to the deck list of Izzet")
        self.assertEqual(
            [row for row in self.rows()], [("Counterspell", None, 1, [])],
        )
        self.assertEqual(replaced["deck"]["categories"], [])
        self.assertEqual(
            replaced["message"],
            "Replaced the deck list of Izzet with 1 card (it had 3 cards)",
        )
        first, second = sorted(
            (e for e in self.activity() if e["action"] == "deck_import"), key=lambda e: e["id"]
        )
        self.assertEqual(
            first["blocked_by"],
            f"Undo “{second['summary']}” first; it changed the same deck list.",
        )

        self.client.post(f"/activity/{second['id']}/undo")
        self.assertEqual(self.deck_view(), after_adding)
        self.assertEqual(self.rows(), [("Lightning Bolt", "lea", 3, ["Burn*", "Removal"])])
        self.client.post(f"/activity/{first['id']}/undo")
        self.assertEqual(self.deck_view(), start)

    def test_flags_and_order_come_from_the_list_unless_the_category_exists(self):
        self.category("Ramp", counts_in_price=False)

        self.import_list(
            [{"card_id": self.bolt, "quantity": 1, "categories": ["Maybe", "RAMP"]},
             {"card_id": self.counter, "quantity": 1, "categories": ["Commander"]}],
            categories=[{"name": "Commander"},
                        {"name": "maybe", "counts_in_deck": False, "counts_in_price": False},
                        {"name": "Ramp"},
                        {"name": "Unused"}],
        )

        self.assertEqual(
            [(c["name"], c["counts_in_deck"], c["counts_in_price"])
             for c in self.deck_view()["categories"]],
            [("Ramp", True, False), ("Commander", True, True), ("maybe", False, False)],
        )

    def test_nothing_changes_unless_the_whole_list_fits(self):
        self.add_entry(printing_id=1, quantity=998)
        before = self.deck_view()

        self.import_list([{"card_id": 999, "quantity": 1}], 404)
        self.import_list([{"card_id": self.counter, "printing_id": 1, "quantity": 1}], 422)
        self.import_list([{"card_id": self.bolt, "quantity": 1, "categories": [" "]}], 422)
        self.import_list([{"card_id": self.counter, "quantity": 1},
                          {"card_id": self.bolt, "printing_id": 1, "quantity": 2}], 422)
        self.import_list([], 422)

        self.assertEqual(self.deck_view(), before)
        self.assertFalse(any(e["action"] == "deck_import" for e in self.activity()))

    def test_deleting_the_deck_holds_back_undoing_the_import(self):
        self.import_list([{"card_id": self.bolt, "quantity": 1}])
        self.client.delete(f"/locations/{self.deck}")

        entry = next(e for e in self.activity() if e["action"] == "deck_import")

        self.assertEqual(
            entry["blocked_by"],
            "Undo “Deleted the deck Izzet” first; it changed the same location.",
        )


if __name__ == "__main__":
    unittest.main()
