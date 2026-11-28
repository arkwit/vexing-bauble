import unittest

from models import Card, DeckCategory, DeckEntry, DeckEntryCategory
from test_locations import LocationTestCase


class BuildTests(LocationTestCase):
    def build(self, deck_id: int, copy_ids=(), swap_out=(), status: int = 200) -> dict:
        response = self.client.post(
            f"/decks/{deck_id}/build",
            json={"copy_ids": list(copy_ids), "swap_out": list(swap_out)},
        )
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_gathered_copies_move_in_and_remember_their_way_home(self):
        in_hobbit = self.add(self.box)
        self.move([in_hobbit], self.other_deck)
        in_box, unassigned = self.add(self.box), self.add()
        before = self.state()

        result = self.build(self.deck, [in_hobbit, in_box, unassigned])

        self.assertEqual(result["message"], "Built Sauron: 3 copies gathered (1 from Hobbit)")
        self.assertEqual(
            [self.where(copy_id) for copy_id in (in_hobbit, in_box, unassigned)],
            [(self.deck, self.box), (self.deck, self.box), (self.deck, None)],
        )
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(
            (latest["action"], latest["summary"], latest["undo_effect"]),
            ("deck_build", result["message"], "Puts 3 copies back as they were."),
        )
        self.undo_latest()
        self.assertEqual(self.state(), before)

    def test_a_copy_it_replaces_goes_home(self):
        # A proxy in the deck, and a real copy in the box to take its place.
        proxy = self.add(self.binder)
        self.move([proxy], self.deck)
        real = self.add(self.box)

        result = self.build(self.deck, [real], swap_out=[proxy])

        self.assertEqual(
            result["message"], "Built Sauron: 1 copy gathered; 1 copy it replaces went back"
        )
        self.assertEqual(self.where(real), (self.deck, self.box))
        self.assertEqual(self.where(proxy), (self.binder, None))

    def test_only_free_or_deck_copies_can_be_gathered(self):
        lent = self.add(self.box)
        self.client.post("/loans", json={"borrower": "Max", "copy_ids": [lent]})
        in_box, elsewhere = self.add(self.box), self.add(self.box)
        in_deck = self.add(self.box)
        self.move([in_deck], self.deck)

        self.build(self.deck, [lent], status=422)
        self.build(self.deck, [999], status=404)
        self.build(self.deck, [in_box], swap_out=[elsewhere], status=422)
        self.build(self.deck, [in_deck], swap_out=[in_deck], status=422)
        self.build(self.deck, status=422)
        self.build(self.box, [in_box], status=404)
        # Already in the deck: nothing to do, nothing logged.
        self.assertEqual(self.build(self.deck, [in_deck])["message"], "Nothing to change in Sauron.")
        self.assertNotEqual(self.client.get("/activity").json()[0]["action"], "deck_build")


class NeedsTests(LocationTestCase):
    def test_what_each_deck_gathers_per_card(self):
        with self.session() as session:
            counter = Card(oracle_id="oracle-counter", name="Counterspell")
            session.add(counter)
            session.flush()
            maybe = DeckCategory(deck_id=self.deck, name="Maybeboard", position=0,
                                 counts_in_deck=False, counts_in_price=False)
            side = DeckCategory(deck_id=self.deck, name="Sideboard", position=1,
                                counts_in_deck=False, counts_in_price=True)
            entries = [
                DeckEntry(deck_id=self.deck, card_id=self.card_id, quantity=2),
                DeckEntry(deck_id=self.deck, card_id=self.card_id, printing_id=1, quantity=1),
                DeckEntry(deck_id=self.deck, card_id=counter.id, quantity=1),
                DeckEntry(deck_id=self.other_deck, card_id=self.card_id, quantity=4),
            ]
            session.add_all([maybe, side, *entries])
            session.flush()
            session.add_all([
                DeckEntryCategory(entry_id=entries[1].id, category_id=maybe.id, is_primary=True),
                DeckEntryCategory(entry_id=entries[2].id, category_id=side.id, is_primary=True),
            ])
            session.commit()
            counter_id = counter.id

        response = self.client.get("/decks/needs")

        self.assertEqual(response.status_code, 200, response.text)
        # The maybeboard gathers nothing; a sideboard that counts in price does.
        self.assertEqual(
            sorted((need["deck_id"], need["card_id"], need["quantity"]) for need in response.json()),
            sorted([(self.deck, self.card_id, 2), (self.deck, counter_id, 1),
                    (self.other_deck, self.card_id, 4)]),
        )


if __name__ == "__main__":
    unittest.main()
