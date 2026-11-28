import unittest

from models import Card, Printing
from support import ApiTestCase


class DeckTestCase(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            bolt = Card(oracle_id="oracle-bolt", name="Lightning Bolt", type_line="Instant")
            counter = Card(oracle_id="oracle-counter", name="Counterspell", type_line="Instant")
            session.add_all([bolt, counter])
            session.flush()
            session.add_all(
                [
                    Printing(id=1, card_id=bolt.id, scryfall_id="bolt-lea",
                             set_code="lea", collector_number="161"),
                    Printing(id=2, card_id=bolt.id, scryfall_id="bolt-m10",
                             set_code="m10", collector_number="146"),
                    Printing(id=3, card_id=counter.id, scryfall_id="counter-lea",
                             set_code="lea", collector_number="54"),
                ]
            )
            session.commit()
            self.bolt, self.counter = bolt.id, counter.id
        self.deck = self.location("Izzet", kind="deck", format="modern")
        self.box = self.location("Box", storage_type="box")

    def location(self, name: str, **values) -> int:
        response = self.client.post("/locations", json={"name": name, **values})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def deck_view(self, deck_id: int | None = None) -> dict:
        response = self.client.get(f"/decks/{deck_id or self.deck}")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def add_entry(self, status: int = 201, **body) -> dict:
        response = self.client.post(f"/decks/{self.deck}/entries", json=body)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def category(self, name: str, **flags) -> int:
        response = self.client.post(
            f"/decks/{self.deck}/categories", json={"name": name, **flags}
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]


class EntryTests(DeckTestCase):
    def test_cards_join_the_list_by_printing_oracle_id_or_card_id(self):
        first = self.add_entry(scryfall_id="bolt-lea", quantity=2)
        again = self.add_entry(printing_id=1)
        self.add_entry(oracle_id="oracle-bolt")
        self.add_entry(card_id=self.counter, quantity=2)

        self.assertEqual(again["id"], first["id"])
        self.assertEqual(again["quantity"], 3)
        self.assertEqual(
            [
                (entry["card_name"], entry["set_code"], entry["quantity"])
                for entry in self.deck_view()["entries"]
            ],
            [("Counterspell", None, 2), ("Lightning Bolt", "lea", 3), ("Lightning Bolt", None, 1)],
        )

    def test_card_and_printing_must_agree(self):
        self.add_entry(422, scryfall_id="bolt-lea", card_id=self.counter)
        self.add_entry(422, scryfall_id="bolt-lea", printing_id=2)
        self.add_entry(404, scryfall_id="unknown")
        self.add_entry(404, printing_id=999)
        self.add_entry(422, quantity=1)
        self.add_entry(422, card_id=self.bolt, quantity=0)

    def test_entries_change_quantity_printing_and_categories(self):
        entry = self.add_entry(card_id=self.bolt)
        removal = self.category("Removal")
        url = f"/decks/{self.deck}/entries/{entry['id']}"

        changed = self.client.put(
            url, json={"quantity": 4, "printing_id": 2, "categories": [{"category_id": removal}]}
        )
        wrong_printing = self.client.put(url, json={"printing_id": 3})

        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(
            (changed.json()["quantity"], changed.json()["set_code"], changed.json()["categories"]),
            (4, "m10", [{"category_id": removal, "is_primary": True}]),
        )
        self.assertEqual(wrong_printing.status_code, 422, wrong_printing.text)

        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertEqual(self.deck_view()["entries"], [])

    def test_a_printing_already_listed_merges_the_entries(self):
        # One entry per card, printing and main category, as when adding.
        removal, instants = self.category("Removal"), self.category("Instants")
        sideboard = self.category("Sideboard", counts_in_deck=False)
        self.add_entry(scryfall_id="bolt-lea", quantity=2,
                       categories=[{"category_id": removal}, {"category_id": instants}])
        self.add_entry(scryfall_id="bolt-lea", quantity=1, categories=[{"category_id": sideboard}])
        loose = self.add_entry(card_id=self.bolt, categories=[{"category_id": removal}])
        url = f"/decks/{self.deck}/entries/{loose['id']}"

        response = self.client.put(url, json={"printing_id": 1})

        self.assertEqual(response.status_code, 200, response.text)
        merged = response.json()
        self.assertEqual(
            (merged["id"], merged["set_code"], merged["quantity"], merged["categories"]),
            (loose["id"], "lea", 3, [{"category_id": removal, "is_primary": True},
                                     {"category_id": instants, "is_primary": False}]),
        )
        # The sideboard's entry of the printing stays apart.
        self.assertEqual(
            sorted((entry["id"] == loose["id"], entry["quantity"])
                   for entry in self.deck_view()["entries"]),
            [(False, 1), (True, 3)],
        )

        self.add_entry(scryfall_id="bolt-m10", quantity=997, categories=[{"category_id": removal}])
        too_many = self.client.put(url, json={"printing_id": 2})
        self.assertEqual(too_many.status_code, 422, too_many.text)
        self.assertEqual(len(self.deck_view()["entries"]), 3)

    def test_adding_a_card_keeps_deck_and_sideboard_apart(self):
        sideboard = self.category("Sideboard", counts_in_deck=False)
        main = self.add_entry(printing_id=1, quantity=3)

        side = self.add_entry(printing_id=1, categories=[{"category_id": sideboard}])
        again = self.add_entry(printing_id=1)

        self.assertNotEqual(side["id"], main["id"])
        self.assertEqual((again["id"], again["quantity"]), (main["id"], 4))

    def test_only_decks_have_lists(self):
        self.assertEqual(self.client.get(f"/decks/{self.box}").status_code, 404)
        response = self.client.post(f"/decks/{self.box}/entries", json={"card_id": self.bolt})
        self.assertEqual(response.status_code, 404)


class CategoryTests(DeckTestCase):
    def test_one_primary_category_per_entry(self):
        removal, instants = self.category("Removal"), self.category("Instants")

        chosen = self.add_entry(
            card_id=self.bolt,
            categories=[{"category_id": instants}, {"category_id": removal, "is_primary": True}],
        )
        first_wins = self.add_entry(
            card_id=self.counter,
            categories=[{"category_id": instants}, {"category_id": removal}],
        )
        self.add_entry(
            422,
            scryfall_id="bolt-m10",
            categories=[
                {"category_id": instants, "is_primary": True},
                {"category_id": removal, "is_primary": True},
            ],
        )

        self.assertEqual(
            chosen["categories"],
            [{"category_id": removal, "is_primary": True},
             {"category_id": instants, "is_primary": False}],
        )
        self.assertEqual(first_wins["categories"][0], {"category_id": instants, "is_primary": True})

    def test_names_are_unique_per_deck_and_sideboards_do_not_count(self):
        sideboard = self.category("Sideboard", counts_in_deck=False, counts_in_price=False)
        duplicate = self.client.post(f"/decks/{self.deck}/categories", json={"name": "sideboard"})
        other_deck = self.location("Mono Red", kind="deck")
        elsewhere = self.client.post(f"/decks/{other_deck}/categories", json={"name": "Sideboard"})

        self.assertEqual(duplicate.status_code, 409, duplicate.text)
        self.assertEqual(elsewhere.status_code, 201, elsewhere.text)
        [category] = self.deck_view()["categories"]
        self.assertEqual(
            category,
            {"id": sideboard, "name": "Sideboard", "position": 0,
             "counts_in_deck": False, "counts_in_price": False},
        )
        # A category of another deck cannot be used here.
        self.add_entry(
            404, card_id=self.bolt, categories=[{"category_id": elsewhere.json()["id"]}]
        )

    def test_categories_can_be_reordered_renamed_and_deleted(self):
        ramp, draw, lands = self.category("Ramp"), self.category("Draw"), self.category("Lands")
        url = f"/decks/{self.deck}/categories"

        incomplete = self.client.put(f"{url}/order", json={"category_ids": [lands, ramp]})
        ordered = self.client.put(f"{url}/order", json={"category_ids": [lands, ramp, draw]})
        renamed = self.client.put(f"{url}/{draw}", json={"name": "Card Draw"})

        self.assertEqual(incomplete.status_code, 422, incomplete.text)
        self.assertEqual([item["name"] for item in ordered.json()], ["Lands", "Ramp", "Draw"])
        self.assertEqual(renamed.json()["name"], "Card Draw")

        # The entry's next category (in deck order) becomes primary.
        entry = self.add_entry(
            card_id=self.bolt,
            categories=[
                {"category_id": draw},
                {"category_id": ramp, "is_primary": True},
                {"category_id": lands},
            ],
        )
        self.assertEqual(self.client.delete(f"{url}/{ramp}").status_code, 204)
        [entry] = self.deck_view()["entries"]
        self.assertEqual(
            entry["categories"],
            [{"category_id": lands, "is_primary": True},
             {"category_id": draw, "is_primary": False}],
        )


class CardDataTests(DeckTestCase):
    def test_entries_bring_what_statistics_and_format_checks_need(self):
        from decimal import Decimal

        with self.session() as session:
            bolt = session.get(Card, self.bolt)
            bolt.mana_cost = "{R}"
            bolt.oracle_text = "Lightning Bolt deals 3 damage to any target."
            bolt.filter_data = {
                "cmc": 1.0, "color_identity": ["R"],
                "legalities": {"commander": "legal", "standard": "not_legal"},
            }
            delver = Card(oracle_id="oracle-delver", name="Delver of Secrets // Insectile Aberration",
                          type_line="Creature — Human Wizard // Creature — Human Insect",
                          filter_data={"cmc": 1.0, "color_identity": ["U"],
                                       "card_faces": [{"mana_cost": "{U}"}, {"mana_cost": ""}]})
            tower = Card(oracle_id="oracle-tower", name="Command Tower", type_line="Land",
                         filter_data={"cmc": 0.0, "color_identity": [],
                                      "produced_mana": ["B", "G", "R", "U", "W"]})
            session.add_all([bolt, delver, tower])
            for printing_id, price in ((1, None), (2, Decimal("0.35"))):
                printing = session.get(Printing, printing_id)
                printing.eur_price = price
                session.add(printing)
            lea = session.get(Printing, 1)
            lea.eur_foil_price = Decimal("120")
            session.commit()
            delver_id, tower_id = delver.id, tower.id

        self.add_entry(printing_id=1)
        self.add_entry(card_id=self.bolt)
        self.add_entry(card_id=delver_id)
        self.add_entry(card_id=tower_id)
        entries = {
            (entry["card_name"], entry["set_code"]): entry for entry in self.deck_view()["entries"]
        }

        bolt_lea = entries[("Lightning Bolt", "lea")]
        self.assertEqual(
            {key: bolt_lea[key] for key in ("cmc", "mana_cost", "color_identity", "produced_mana",
                                             "oracle_text", "price_eur")},
            {"cmc": 1.0, "mana_cost": "{R}", "color_identity": ["R"], "produced_mana": [],
             "oracle_text": "Lightning Bolt deals 3 damage to any target.", "price_eur": 120.0},
        )
        self.assertEqual(bolt_lea["legalities"], {"commander": "legal", "standard": "not_legal"})
        # Without a printing: the cheapest of the card's printings.
        self.assertEqual(entries[("Lightning Bolt", None)]["price_eur"], 0.35)
        self.assertEqual(entries[("Delver of Secrets // Insectile Aberration", None)]["mana_cost"], "{U}")
        self.assertEqual(entries[("Command Tower", None)]["produced_mana"], ["B", "G", "R", "U", "W"])
        self.assertIsNone(entries[("Command Tower", None)]["price_eur"])


class TemplateAndDeleteTests(DeckTestCase):
    def test_a_template_adds_the_categories_the_deck_lacks_in_order(self):
        self.category("ramp")

        response = self.client.post(
            f"/decks/{self.deck}/categories/batch",
            json={"categories": [
                {"name": "Commander"}, {"name": "Ramp"}, {"name": "Draw"}, {"name": "draw"},
                {"name": "Sideboard", "counts_in_deck": False, "counts_in_price": False},
            ]},
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            [(c["name"], c["position"], c["counts_in_deck"], c["counts_in_price"])
             for c in response.json()],
            [("ramp", 0, True, True), ("Commander", 1, True, True), ("Draw", 2, True, True),
             ("Sideboard", 3, False, False)],
        )
        empty = self.client.post(f"/decks/{self.deck}/categories/batch", json={"categories": []})
        self.assertEqual(empty.status_code, 422, empty.text)

    def test_category_names_keep_out_what_lists_use_as_separators(self):
        # Archidekt's "[Removal,Draw{noDeck}]" would split them.
        for name in ("Removal, Spot", "Draw [cheap]", "Ramp{x}"):
            response = self.client.post(f"/decks/{self.deck}/categories", json={"name": name})
            self.assertEqual(response.status_code, 422, name)
        ramp = self.category("Ramp")
        renamed = self.client.put(f"/decks/{self.deck}/categories/{ramp}", json={"name": "Ramp, mana"})
        batch = self.client.post(
            f"/decks/{self.deck}/categories/batch", json={"categories": [{"name": "A,B"}]}
        )
        imported = self.client.post(
            f"/decks/{self.deck}/import",
            json={"entries": [{"card_id": self.bolt, "quantity": 1, "categories": ["X]"]}]},
        )

        self.assertEqual(
            [renamed.status_code, batch.status_code, imported.status_code], [422, 422, 422]
        )

    def test_new_counting_categories_go_before_the_boards_at_the_end(self):
        self.client.post(
            f"/decks/{self.deck}/categories/batch",
            json={"categories": [
                {"name": "Ramp"},
                {"name": "Sideboard", "counts_in_deck": False},
                {"name": "Maybeboard", "counts_in_deck": False, "counts_in_price": False},
            ]},
        )

        self.category("Combo")
        self.category("Considering", counts_in_deck=False)
        self.client.post(
            f"/decks/{self.deck}/import",
            json={"entries": [{"card_id": self.bolt, "quantity": 1, "categories": ["Burn"]}]},
        )

        self.assertEqual(
            [category["name"] for category in self.deck_view()["categories"]],
            ["Ramp", "Combo", "Burn", "Sideboard", "Maybeboard", "Considering"],
        )

    def test_deleting_a_category_merges_twins_and_can_be_undone(self):
        burn, removal = self.category("Burn"), self.category("Removal")
        self.add_entry(printing_id=1, quantity=2,
                       categories=[{"category_id": burn}, {"category_id": removal}])
        self.add_entry(printing_id=1, quantity=1, categories=[{"category_id": removal}])
        before = self.deck_view()

        response = self.client.delete(f"/decks/{self.deck}/categories/{burn}")

        self.assertEqual(response.status_code, 204, response.text)
        [entry] = self.deck_view()["entries"]
        self.assertEqual(
            (entry["quantity"], entry["categories"]),
            (3, [{"category_id": removal, "is_primary": True}]),
        )
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(latest["action"], "category_delete")
        self.assertEqual(latest["summary"], "Deleted the category Burn from Izzet (2 cards in it)")

        self.assertEqual(self.client.post(f"/activity/{latest['id']}/undo").status_code, 200)
        self.assertEqual(self.deck_view(), before)


class DeckLifeTests(DeckTestCase):
    def add_copy(self, location_id: int | None) -> int:
        response = self.client.post(
            "/printings/1/copies",
            json={"printing_id": 1, "condition": "Near Mint", "finish": "Nonfoil",
                  "language": "English", "location_id": location_id},
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def test_copies_move_between_decks_and_are_listed_in_one(self):
        copy_id = self.add_copy(self.box)
        other = self.location("Mono Red", kind="deck")

        self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "location_id": self.deck})
        self.assertEqual(self.deck_view()["copy_ids"], [copy_id])
        self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "location_id": other})

        self.assertEqual(self.deck_view()["copy_ids"], [])
        self.assertEqual(self.deck_view(other)["copy_ids"], [copy_id])

    def test_a_deleted_deck_comes_back_with_its_list(self):
        removal = self.category("Removal")
        self.add_entry(scryfall_id="bolt-lea", quantity=4,
                       categories=[{"category_id": removal}])
        copy_id = self.add_copy(self.box)
        self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "location_id": self.deck})
        before = self.deck_view()

        self.assertEqual(self.client.delete(f"/locations/{self.deck}").status_code, 200)
        self.assertEqual(self.client.get(f"/decks/{self.deck}").status_code, 404)
        latest = self.client.get("/activity").json()[0]
        undone = self.client.post(f"/activity/{latest['id']}/undo")

        self.assertEqual(undone.status_code, 200, undone.text)
        self.assertEqual(self.deck_view(), before)


if __name__ == "__main__":
    unittest.main()
