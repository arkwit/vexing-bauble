import unittest

import services.scryfall_catalog as scryfall_catalog
from models import Card, Printing, ScryfallCatalogState
from test_decks import DeckTestCase


class ResolveTests(DeckTestCase):
    def setUp(self):
        super().setUp()
        # support.ApiTestCase restores the status after each test.
        scryfall_catalog._catalog_status["status"] = "ready"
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

    def test_the_latest_printing_to_play_with_not_an_oversized_or_gold_bordered_one(self):
        with self.session() as session:
            lotus = Card(oracle_id="oracle-lotus", name="Black Lotus", type_line="Artifact",
                         latest_scryfall_id="Black Lotus-ovnt")
            only_odd = Card(oracle_id="oracle-odd", name="Odd Card", type_line="Artifact",
                            latest_scryfall_id="Odd Card-ovnt")
            session.add_all([lotus, only_odd])
            session.flush()
            printing = lambda card, set_code, released, **data: Printing(  # noqa: E731
                card_id=card.id, scryfall_id=f"{card.name}-{set_code}", set_code=set_code,
                collector_number="1", released_at=released,
                filter_data={"games": ["paper"], "set_type": "core", **data},
            )
            session.add_all([
                printing(lotus, "lea", "1993-08-05"),
                # A gold-bordered or anniversary card, an online one, an
                # oversized one: newer, but not to play with.
                printing(lotus, "30a", "2022-11-28", set_type="memorabilia"),
                printing(lotus, "vma", "2014-06-16", digital=True, games=["mtgo"]),
                printing(lotus, "ovnt", "2023-12-08", set_type="memorabilia", oversized=True),
                printing(only_odd, "ovnt", "2023-12-08", oversized=True),
            ])
            session.commit()

        lotus, odd = self.resolve({"name": "Black Lotus"}, {"name": "Odd Card"})

        self.assertEqual((lotus["printing"]["set_code"], lotus["printing_source"]), ("lea", "latest"))
        # Without a printing to play with, the latest one still.
        self.assertEqual(odd["printing"]["set_code"], "ovnt")

    def test_names_wait_for_the_catalog(self):
        # A catalog still loading would call cards missing that are not.
        scryfall_catalog._catalog_status["status"] = "downloading"

        response = self.client.post("/cards/resolve", json={"lines": [{"name": "Lightning Bolt"}]})

        self.assertEqual(response.status_code, 503, response.text)
        self.assertIn("catalog", response.json()["detail"])

    def test_the_index_follows_catalog_updates(self):
        with self.session() as session:
            session.add(ScryfallCatalogState(id=1, bulk_updated_at="2026-11-01"))
            session.commit()
        self.assertIsNotNone(self.resolve({"name": "Counterspell"})[0]["card"])

        # An update renames a card: as many cards as before, the same ids.
        with self.session() as session:
            counter = session.get(Card, self.counter)
            counter.name = "Counterspell Renamed"
            state = session.get(ScryfallCatalogState, 1)
            state.bulk_updated_at = "2026-11-28"
            session.add_all([counter, state])
            session.commit()

        renamed, old = self.resolve({"name": "Counterspell Renamed"}, {"name": "Counterspell"})
        self.assertEqual(renamed["card"]["id"], self.counter)
        self.assertIsNone(old["card"])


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

    def test_in_one_list_a_line_without_category_never_joins_the_sideboard(self):
        # Archidekt lists uncategorized cards last.
        self.import_list([
            {"card_id": self.bolt, "printing_id": 1, "quantity": 2, "categories": ["Sideboard"]},
            {"card_id": self.bolt, "printing_id": 1, "quantity": 4},
        ])

        self.assertEqual(self.rows(), [
            ("Lightning Bolt", "lea", 2, ["Sideboard*"]),
            ("Lightning Bolt", "lea", 4, []),
        ])

    def test_adding_raises_the_cards_the_deck_has(self):
        ramp = self.category("Ramp")
        sideboard = self.category("Sideboard", counts_in_deck=False)
        self.add_entry(printing_id=1, categories=[{"category_id": ramp}])
        self.add_entry(card_id=self.counter, categories=[{"category_id": sideboard}])

        # No category, a printing the list did not name: the deck's entry.
        self.import_list([
            {"card_id": self.bolt, "printing_id": 1, "quantity": 1, "match_any_printing": True},
            {"card_id": self.bolt, "printing_id": 2, "quantity": 1, "match_any_printing": True},
        ])
        self.assertEqual(self.rows(), [
            ("Counterspell", None, 1, ["Sideboard*"]),
            ("Lightning Bolt", "lea", 3, ["Ramp*"]),
        ])

        # A printing the list names stays apart; the main deck's card does
        # not join the sideboard's.
        self.import_list([
            {"card_id": self.bolt, "printing_id": 2, "quantity": 1},
            {"card_id": self.counter, "quantity": 1, "match_any_printing": True},
        ])
        self.assertEqual(self.rows(), [
            ("Counterspell", None, 1, ["Sideboard*"]),
            ("Counterspell", None, 1, []),
            ("Lightning Bolt", "lea", 3, ["Ramp*"]),
            ("Lightning Bolt", "m10", 1, []),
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
