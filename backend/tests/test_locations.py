import unittest

from sqlmodel import select

from models import Card, DeckCategory, DeckEntry, DeckEntryCategory, OwnedCopy, Printing
from support import ApiTestCase


class LocationTestCase(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            card = Card(oracle_id="oracle-bolt", name="Lightning Bolt")
            session.add(card)
            session.flush()
            session.add(
                Printing(
                    id=1,
                    card_id=card.id,
                    scryfall_id="bolt",
                    set_code="lea",
                    collector_number="161",
                )
            )
            session.commit()
            self.card_id = card.id
        self.box = self.location("Box", storage_type="box")
        self.binder = self.location("Binder")
        self.deck = self.location("Sauron", kind="deck", format="commander")
        self.other_deck = self.location("Hobbit", kind="deck")

    def location(self, name: str, **values) -> int:
        response = self.client.post("/locations", json={"name": name, **values})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def add(self, location_id: int | None = None) -> int:
        response = self.client.post(
            "/printings/1/copies",
            json={
                "printing_id": 1,
                "condition": "Near Mint",
                "finish": "Nonfoil",
                "language": "English",
                "location_id": location_id,
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def move(self, copy_ids: list[int], location_id: int | None) -> None:
        response = self.client.put(
            "/copies/bulk", json={"copy_ids": copy_ids, "location_id": location_id}
        )
        self.assertEqual(response.status_code, 200, response.text)

    def where(self, copy_id: int) -> tuple[int | None, int | None]:
        """(location_id, home_location_id) of a copy."""
        with self.session() as session:
            copy = session.get(OwnedCopy, copy_id)
            return copy.location_id, copy.home_location_id

    def state(self):
        with self.session() as session:
            return [
                [row.model_dump() for row in session.exec(select(model)).all()]
                for model in (OwnedCopy, DeckEntry, DeckCategory, DeckEntryCategory)
            ] + [self.client.get("/locations").json()]

    def undo_latest(self) -> None:
        """Undoes the latest change still in effect."""
        latest = next(
            entry for entry in self.client.get("/activity").json() if entry["undone_at"] is None
        )
        response = self.client.post(f"/activity/{latest['id']}/undo")
        self.assertEqual(response.status_code, 200, response.text)


class OnePlaceTests(LocationTestCase):
    def test_a_copy_is_only_ever_in_one_place(self):
        copies = [self.add(self.box), self.add(self.box), self.add()]

        for target in (self.deck, self.other_deck, self.binder, None, self.deck):
            self.move(copies[:2], target)

            collection = self.client.get("/collection").json()
            listed = [
                copy
                for card in collection
                for printing in card["printings"]
                for copy in printing["copies"]
            ]
            # Every copy shows up once, with one location: the last target.
            self.assertEqual(sorted(copy["id"] for copy in listed), sorted(copies))
            for copy in listed:
                if copy["id"] in copies[:2]:
                    self.assertEqual(copy["location_id"], target)

    def test_a_deck_remembers_where_its_copies_came_from(self):
        from_box, from_nowhere = self.add(self.box), self.add()

        self.move([from_box, from_nowhere], self.deck)
        self.assertEqual(self.where(from_box), (self.deck, self.box))
        self.assertEqual(self.where(from_nowhere), (self.deck, None))

        # From deck to deck, the home stays.
        self.move([from_box], self.other_deck)
        self.assertEqual(self.where(from_box), (self.other_deck, self.box))

        # Back in storage, a copy is home and needs none.
        self.move([from_box], self.binder)
        self.assertEqual(self.where(from_box), (self.binder, None))

    def test_editing_one_copy_follows_the_same_rule(self):
        copy_id = self.add(self.box)

        response = self.client.put(
            f"/copies/{copy_id}",
            json={
                "condition": "Near Mint",
                "finish": "Nonfoil",
                "language": "English",
                "location_id": self.deck,
            },
        )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["home_location_id"], self.box)
        self.assertEqual(
            self.client.get("/activity").json()[0]["summary"],
            "Changed location of Lightning Bolt (LEA #161)",
        )

    def test_undoing_a_move_into_a_deck_puts_the_copy_back(self):
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)

        self.undo_latest()

        self.assertEqual(self.where(copy_id), (self.box, None))


class DeleteTests(LocationTestCase):
    def fill_deck(self) -> None:
        with self.session() as session:
            category = DeckCategory(deck_id=self.deck, name="Removal", position=0)
            entry = DeckEntry(deck_id=self.deck, card_id=self.card_id, printing_id=1, quantity=4)
            session.add_all([category, entry])
            session.flush()
            session.add(
                DeckEntryCategory(entry_id=entry.id, category_id=category.id, is_primary=True)
            )
            session.commit()

    def test_deleting_a_deck_sends_its_copies_home_and_undo_brings_it_all_back(self):
        from_box, from_nowhere = self.add(self.box), self.add()
        self.move([from_box, from_nowhere], self.deck)
        self.fill_deck()
        before = self.state()

        response = self.client.delete(f"/locations/{self.deck}")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.where(from_box), (self.box, None))
        self.assertEqual(self.where(from_nowhere), (None, None))
        copies, entries, categories, links, _ = self.state()
        self.assertEqual((entries, categories, links), ([], [], []))
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(
            latest["summary"],
            "Deleted the deck Sauron (1 copy back in storage, 1 copy now unassigned)",
        )
        self.assertEqual(
            latest["undo_effect"],
            "Recreates the deck Sauron with its list and puts 2 copies back as they were.",
        )

        self.undo_latest()

        self.assertEqual(self.state(), before)

    def test_deleting_a_storage_location_clears_the_way_home(self):
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)
        before = self.state()

        self.client.delete(f"/locations/{self.box}")

        self.assertEqual(self.where(copy_id), (self.deck, None))
        self.undo_latest()
        self.assertEqual(self.state(), before)

    def test_copies_only_go_home_to_a_storage_location(self):
        # Should a home ever not be storage, the copy becomes unassigned
        # instead of moving into it.
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)
        with self.session() as session:
            copy = session.get(OwnedCopy, copy_id)
            copy.home_location_id = self.other_deck
            session.add(copy)
            session.commit()

        self.client.delete(f"/locations/{self.deck}")

        self.assertEqual(self.where(copy_id), (None, None))

    def test_a_deleted_copy_comes_back_with_its_home(self):
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)
        self.client.post("/copies/bulk-delete", json={"copy_ids": [copy_id]})

        self.undo_latest()

        self.assertEqual(self.where(copy_id), (self.deck, self.box))


class ConversionTests(LocationTestCase):
    def convert(self, location_id: int, status: int = 200, **body) -> dict:
        response = self.client.post(f"/locations/{location_id}/convert-to-deck", json=body)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_a_location_becomes_a_deck_listing_its_copies(self):
        copies = [self.add(self.box) for _ in range(3)]
        before = self.state()

        deck = self.convert(self.box, format="commander", home_location_id=self.binder)

        self.assertEqual(
            {key: deck[key] for key in ("kind", "storage_type", "format")},
            {"kind": "deck", "storage_type": None, "format": "commander"},
        )
        view = self.client.get(f"/decks/{self.box}").json()
        self.assertEqual(
            [(entry["card_name"], entry["set_code"], entry["quantity"]) for entry in view["entries"]],
            [("Lightning Bolt", "lea", 3)],
        )
        # The copies stay; taking the deck apart puts them into the binder.
        self.assertEqual(view["copy_ids"], copies)
        self.assertEqual({self.where(copy_id) for copy_id in copies}, {(self.box, self.binder)})
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(latest["summary"], "Turned Box into a deck (3 cards in its list)")
        self.assertEqual(
            latest["undo_effect"],
            "Turns Box back into a storage location without a deck list and puts "
            "3 copies back as they were.",
        )

        self.undo_latest()

        self.assertEqual(self.state(), before)

    def test_without_a_home_the_copies_have_none(self):
        copy_id = self.add(self.box)

        self.convert(self.box)
        self.client.delete(f"/locations/{self.box}")

        self.assertEqual(self.where(copy_id), (None, None))

    def test_copies_elsewhere_that_call_it_home_get_the_new_home(self):
        # A home is always a storage location, so the deck's copies are not
        # the only ones whose home changes.
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)
        before = self.state()

        self.convert(self.box, home_location_id=self.binder)

        self.assertEqual(self.where(copy_id), (self.deck, self.binder))
        self.client.delete(f"/locations/{self.deck}")
        self.assertEqual(self.where(copy_id), (self.binder, None))
        self.undo_latest()
        self.undo_latest()
        self.assertEqual(self.state(), before)

    def test_without_a_home_copies_elsewhere_lose_theirs(self):
        copy_id = self.add(self.box)
        self.move([copy_id], self.deck)

        self.convert(self.box)

        self.assertEqual(self.where(copy_id), (self.deck, None))

    def test_only_storage_converts_and_homes_are_other_storage(self):
        loan = self.client.post("/loans", json={"borrower": "Max", "copy_ids": [self.add()]})

        self.assertEqual(self.convert(self.deck, 422)["detail"], "This is a deck already.")
        self.assertEqual(
            self.convert(loan.json()["id"], 422)["detail"],
            "Only storage locations can become decks.",
        )
        self.convert(self.box, 422, home_location_id=self.box)
        self.convert(self.box, 422, home_location_id=self.deck)

    def test_moving_copies_out_blocks_undoing_the_conversion(self):
        copy_id = self.add(self.box)
        self.convert(self.box)
        self.move([copy_id], self.binder)

        conversion = self.client.get("/activity").json()[1]

        self.assertEqual(
            conversion["blocked_by"],
            "Undo “Moved Lightning Bolt (LEA #161) to Binder” first; "
            "it changed the same location.",
        )


class KindTests(LocationTestCase):
    def test_decks_have_a_format_and_no_storage_type(self):
        locations = {location["id"]: location for location in self.client.get("/locations").json()}

        self.assertEqual(
            {key: locations[self.deck][key] for key in ("kind", "storage_type", "format")},
            {"kind": "deck", "storage_type": None, "format": "commander"},
        )
        self.assertEqual(
            {key: locations[self.box][key] for key in ("kind", "storage_type", "format")},
            {"kind": "storage", "storage_type": "box", "format": None},
        )

    def test_updates_keep_the_kind(self):
        # The location dialog sends no kind; a deck stays a deck.
        kept = self.client.put(
            f"/locations/{self.deck}",
            json={"name": "Sauron", "color": "#123456", "format": "modern"},
        )
        changed = self.client.put(
            f"/locations/{self.box}", json={"name": "Box", "kind": "deck"}
        )

        self.assertEqual(kept.status_code, 200, kept.text)
        self.assertEqual((kept.json()["kind"], kept.json()["format"]), ("deck", "modern"))
        self.assertEqual(changed.status_code, 422, changed.text)

    def test_fields_left_out_stay(self):
        # What the location dialog sends: no format, no notes.
        self.client.put(f"/locations/{self.deck}", json={"name": "Sauron", "notes": "EDH"})
        renamed = self.client.put(
            f"/locations/{self.deck}",
            json={"name": "Sauron's Deck", "color": "#5b9465", "cover_printing_id": None,
                  "storage_type": "binder"},
        )

        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(
            {key: renamed.json()[key] for key in ("name", "format", "notes", "storage_type")},
            {"name": "Sauron's Deck", "format": "commander", "notes": "EDH", "storage_type": None},
        )


if __name__ == "__main__":
    unittest.main()
