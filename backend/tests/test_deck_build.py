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


class TakeApartTests(LocationTestCase):
    def take_apart(self, copies: list[tuple[int, int | None]], status: int = 200, **body) -> dict:
        response = self.client.post(
            f"/decks/{self.deck}/take-apart",
            json={"copies": [{"copy_id": c, "location_id": l} for c, l in copies], **body},
        )
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_built_and_taken_apart_every_copy_is_back_where_it_was(self):
        from_box, from_binder, unassigned = self.add(self.box), self.add(self.binder), self.add()
        in_hobbit = self.add(self.binder)
        self.move([in_hobbit], self.other_deck)
        start = {copy_id: self.where(copy_id) for copy_id in (from_box, from_binder, in_hobbit)}
        self.client.post(
            f"/decks/{self.deck}/build",
            json={"copy_ids": [from_box, from_binder, unassigned, in_hobbit], "swap_out": []},
        )
        built = self.state()

        # Each to its home; the one without a home where you choose.
        result = self.take_apart([
            (from_box, self.box), (from_binder, self.binder), (in_hobbit, self.binder),
            (unassigned, self.box),
        ])

        self.assertEqual(result["message"], "Took Sauron apart: 4 copies put back")
        self.assertEqual(self.where(from_box), start[from_box])
        self.assertEqual(self.where(from_binder), start[from_binder])
        # It came from Hobbit, but its home is the Binder.
        self.assertEqual(self.where(in_hobbit), (self.binder, None))
        self.assertEqual(self.where(unassigned), (self.box, None))
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(latest["action"], "deck_take_apart")
        self.undo_latest()
        self.assertEqual(self.state(), built)

    def test_tidying_up_says_so_and_counts_the_unassigned(self):
        copy_id = self.add()
        self.move([copy_id], self.deck)

        result = self.take_apart([(copy_id, None)], tidy=True)

        self.assertEqual(result["message"], "Tidied up Sauron: 1 copy put back (1 unassigned)")
        self.assertEqual(self.where(copy_id), (None, None))

    def test_only_deck_copies_go_and_only_into_storage(self):
        in_deck, in_box = self.add(self.box), self.add(self.box)
        self.move([in_deck], self.deck)
        loan = self.client.post("/loans", json={"borrower": "Max", "copy_ids": [self.add()]}).json()

        self.take_apart([(in_box, self.box)], status=422)
        self.take_apart([(in_deck, self.other_deck)], status=422)
        self.take_apart([(in_deck, loan["id"])], status=422)
        self.take_apart([(in_deck, 999)], status=404)
        self.take_apart([(999, None)], status=404)
        self.take_apart([(in_deck, None), (in_deck, self.box)], status=422)
        self.take_apart([], status=422)
        self.assertEqual(self.where(in_deck), (self.deck, self.box))


class NeedsTests(LocationTestCase):
    def test_what_each_deck_gathers_per_card(self):
        with self.session() as session:
            counter = Card(oracle_id="oracle-counter", name="Counterspell")
            forest = Card(oracle_id="oracle-forest", name="Snow-Covered Forest",
                          type_line="Basic Snow Land — Forest")
            session.add_all([counter, forest])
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
                DeckEntry(deck_id=self.other_deck, card_id=forest.id, quantity=12),
            ]
            session.add_all([maybe, side, *entries])
            session.flush()
            session.add_all([
                DeckEntryCategory(entry_id=entries[1].id, category_id=maybe.id, is_primary=True),
                DeckEntryCategory(entry_id=entries[2].id, category_id=side.id, is_primary=True),
            ])
            session.commit()
            counter_id, forest_id = counter.id, forest.id

        response = self.client.get("/decks/needs")

        self.assertEqual(response.status_code, 200, response.text)
        # The maybeboard gathers nothing; a sideboard that counts in price does.
        self.assertEqual(
            sorted(
                (need["deck_id"], need["card_id"], need["quantity"], need["card_name"], need["basic"])
                for need in response.json()
            ),
            sorted([
                (self.deck, self.card_id, 2, "Lightning Bolt", False),
                (self.deck, counter_id, 1, "Counterspell", False),
                (self.other_deck, self.card_id, 4, "Lightning Bolt", False),
                (self.other_deck, forest_id, 12, "Snow-Covered Forest", True),
            ]),
        )


if __name__ == "__main__":
    unittest.main()
