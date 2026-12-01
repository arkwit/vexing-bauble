"""The deck list takes the versions of the copies put into a deck (AP 7.4)."""

import unittest

from models import DeckEntry, Printing
from sqlmodel import select
from test_decks import DeckTestCase

LEA, M10, SHOWCASE = 1, 2, 4


class DeckVersionTests(DeckTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            session.add(Printing(id=SHOWCASE, card_id=self.bolt, scryfall_id="bolt-showcase",
                                 set_code="m10", collector_number="300"))
            session.commit()
        self.sideboard = self.category("Sideboard", counts_in_deck=False, counts_in_price=True)

    def copy(self, printing_id: int, location_id: int | None = None, finish: str = "Nonfoil") -> int:
        response = self.client.post(f"/printings/{printing_id}/copies", json={
            "printing_id": printing_id, "condition": "Near Mint", "finish": finish,
            "language": "English", "location_id": location_id})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def build(self, *copy_ids: int) -> dict:
        response = self.client.post(f"/decks/{self.deck}/build", json={"copy_ids": list(copy_ids)})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def versions(self) -> list[tuple[int, int | None]]:
        with self.session() as session:
            return [(entry.quantity, entry.printing_id)
                    for entry in session.exec(select(DeckEntry).order_by(DeckEntry.id)).all()]

    def test_building_gives_the_entry_the_version_of_the_copy(self):
        self.add_entry(printing_id=LEA, quantity=1)
        copy = self.copy(M10, self.box)

        result = self.build(copy)

        self.assertEqual(self.versions(), [(1, M10)])
        self.assertIn("the deck list shows the version of 1 entry now", result["message"])

    def test_undo_puts_the_version_back(self):
        self.add_entry(printing_id=LEA, quantity=1)
        self.build(self.copy(M10, self.box))

        [entry] = [e for e in self.client.get("/activity").json() if e["action"] == "deck_build"]
        self.assertIn("puts back the version of 1 deck list entry", entry["undo_effect"])
        self.assertEqual(self.client.post(f"/activity/{entry['id']}/undo").status_code, 200)

        self.assertEqual(self.versions(), [(1, LEA)])

    def test_undo_keeps_a_version_chosen_since(self):
        entry_id = self.add_entry(printing_id=LEA, quantity=1)["id"]
        self.build(self.copy(M10, self.box))
        self.client.put(f"/decks/{self.deck}/entries/{entry_id}", json={"printing_id": SHOWCASE})

        [entry] = [e for e in self.client.get("/activity").json() if e["action"] == "deck_build"]
        self.client.post(f"/activity/{entry['id']}/undo")

        self.assertEqual(self.versions(), [(1, SHOWCASE)])

    def test_moving_adding_and_importing_into_the_deck_count_too(self):
        self.add_entry(printing_id=LEA, quantity=1)
        moved = self.copy(M10, self.box)
        self.client.put("/copies/bulk", json={"copy_ids": [moved], "location_id": self.deck})
        self.assertEqual(self.versions(), [(1, M10)])

        self.client.put("/copies/bulk", json={"copy_ids": [moved], "location_id": self.box})
        # Leaving the deck changes nothing.
        self.assertEqual(self.versions(), [(1, M10)])

        self.copy(SHOWCASE, self.deck)
        self.assertEqual(self.versions(), [(1, SHOWCASE)])

        self.client.put(f"/copies/{moved}", json={"location_id": self.deck})
        # One copy each, a tie: the entry keeps its own.
        self.assertEqual(self.versions(), [(1, SHOWCASE)])

    def test_the_version_most_copies_have(self):
        self.add_entry(printing_id=LEA, quantity=3)
        copies = [self.copy(M10, self.box), self.copy(M10, self.box), self.copy(LEA, self.box)]

        self.build(*copies)

        self.assertEqual(self.versions(), [(3, M10)])

    def test_proxies_only_without_a_real_copy(self):
        self.add_entry(printing_id=LEA, quantity=2)
        response = self.client.post(f"/decks/{self.deck}/proxies",
                                    json={"items": [{"printing_id": SHOWCASE, "quantity": 1}]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.versions(), [(2, SHOWCASE)])

        self.build(self.copy(M10, self.box))

        self.assertEqual(self.versions(), [(2, M10)])

    def test_the_main_deck_gets_the_copy_before_the_sideboard(self):
        self.add_entry(printing_id=LEA, quantity=1,
                       categories=[{"category_id": self.sideboard, "is_primary": True}])
        self.add_entry(printing_id=LEA, quantity=1, categories=[])

        self.build(self.copy(M10, self.box))

        self.assertEqual(self.versions(), [(1, LEA), (1, M10)])

    def test_an_entry_keeps_copies_of_its_own_version_and_never_becomes_a_twin(self):
        # Two entries of the card in the main deck: one per version.
        self.add_entry(printing_id=LEA, quantity=1, categories=[])
        self.add_entry(printing_id=M10, quantity=1, categories=[])

        self.build(self.copy(M10, self.box), self.copy(M10, self.box))

        # The M10 entry has its copy; the other holds an M10 too, but taking
        # its version would list the card twice in the same printing.
        self.assertEqual(self.versions(), [(1, LEA), (1, M10)])

    def test_other_changes_to_copies_in_the_deck_leave_the_list_alone(self):
        self.add_entry(printing_id=LEA, quantity=1)
        copy = self.copy(M10, self.deck)
        entry_id = self.versions() and self.client.get(f"/decks/{self.deck}").json()["entries"][0]["id"]
        self.client.put(f"/decks/{self.deck}/entries/{entry_id}", json={"printing_id": SHOWCASE})

        self.client.put("/copies/bulk", json={"copy_ids": [copy], "condition": "Lightly Played"})

        self.assertEqual(self.versions(), [(1, SHOWCASE)])

    def test_cards_the_list_lacks_change_nothing(self):
        self.add_entry(printing_id=3, quantity=1)

        self.build(self.copy(M10, self.box))

        self.assertEqual(self.versions(), [(1, 3)])


if __name__ == "__main__":
    unittest.main()
