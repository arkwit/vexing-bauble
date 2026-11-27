import unittest

from sqlmodel import select

from models import ActivityLog, Location, Card, OwnedCopy, Printing
from support import ApiTestCase


class ActivityTestCase(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            for number, (name, scryfall_id) in enumerate(
                [("Lightning Bolt", "bolt"), ("Counterspell", "counter")], start=1
            ):
                card = Card(oracle_id=f"oracle-{number}", name=name)
                session.add(card)
                session.flush()
                session.add(
                    Printing(
                        id=number,
                        card_id=card.id,
                        scryfall_id=scryfall_id,
                        set_code="lea",
                        collector_number=str(number),
                    )
                )
            session.commit()

    def location(self, name: str) -> int:
        response = self.client.post("/locations", json={"name": name})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["id"]

    def add(self, printing_id: int = 1, **values) -> int:
        body = {
            "printing_id": printing_id,
            "condition": "Near Mint",
            "finish": "Nonfoil",
            "language": "English",
            **values,
        }
        response = self.client.post(f"/printings/{printing_id}/copies", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def state(self):
        """Every copy and location with all their values."""
        with self.session() as session:
            copies = [
                copy.model_dump()
                for copy in session.exec(select(OwnedCopy).order_by(OwnedCopy.id)).all()
            ]
            locations = [
                location.model_dump()
                for location in session.exec(select(Location).order_by(Location.id)).all()
            ]
        return copies, locations

    def activity(self):
        response = self.client.get("/activity")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def latest(self):
        return self.activity()[0]

    def undo(self, entry, status: int = 200):
        response = self.client.post(f"/activity/{entry['id']}/undo")
        self.assertEqual(response.status_code, status, response.text)
        return response


class UndoTests(ActivityTestCase):
    def setUp(self):
        super().setUp()
        self.box = self.location("Box")
        self.copies = [
            self.add(1, location_id=self.box, purchase_price="0.36", purchase_date="2025-09-02"),
            self.add(1, finish="Foil", language="German", notes="signed"),
            self.add(2, condition="excellent", purchase_price="12.50"),
        ]

    def test_bulk_edit_is_undone_completely(self):
        before = self.state()
        response = self.client.put(
            "/copies/bulk",
            json={"copy_ids": self.copies, "condition": "Lightly Played", "location_id": None},
        )
        self.assertEqual(response.status_code, 200, response.text)
        entry = self.latest()
        self.assertEqual(
            entry["summary"],
            "Changed condition and location of 3 copies: Counterspell · Lightning Bolt",
        )
        self.assertEqual(entry["undo_effect"], "Puts 3 copies back as they were.")

        self.undo(entry)

        self.assertEqual(self.state(), before)
        self.assertIsNotNone(self.latest()["undone_at"])
        self.undo(entry, 409)

    def test_deleted_copies_come_back_with_their_ids_and_values(self):
        before = self.state()
        response = self.client.post(
            "/copies/bulk-delete",
            json={"copy_ids": self.copies[:2], "reason": "no longer in the ManaBox export"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        entry = self.latest()
        self.assertEqual(
            entry["summary"],
            "Deleted 2 copies (no longer in the ManaBox export): Lightning Bolt",
        )
        # A new copy after the delete must not take a deleted id.
        self.assertNotIn(self.add(2), self.copies)

        self.undo(entry)

        copies, locations = self.state()
        self.assertEqual(copies[:3], before[0])
        self.assertEqual(locations, before[1])

    def test_import_is_undone_completely(self):
        before = self.state()
        response = self.client.post(
            "/collection/import",
            json={
                "printings": [
                    {
                        "scryfall_id": "bolt",
                        "copies": [
                            {"quantity": 2, "condition": "Near Mint", "finish": "Nonfoil"}
                        ],
                    },
                    {
                        "scryfall_id": "counter",
                        "copies": [{"quantity": 1, "condition": "Near Mint", "finish": "Foil"}],
                    },
                ]
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        entry = self.latest()
        self.assertEqual(
            entry["summary"],
            "Imported 3 copies from ManaBox: Counterspell · Lightning Bolt",
        )
        self.assertEqual(entry["undo_effect"], "Deletes the 3 copies it created.")

        self.undo(entry)

        self.assertEqual(self.state(), before)

    def test_deleted_location_comes_back_with_its_copies(self):
        before = self.state()
        self.assertEqual(self.client.delete(f"/locations/{self.box}").status_code, 200)
        entry = self.latest()
        self.assertEqual(entry["summary"], "Deleted the location Box (1 copy now unassigned)")
        self.assertEqual(
            entry["undo_effect"],
            "Recreates the location Box and puts 1 copy back as they were.",
        )

        self.undo(entry)

        self.assertEqual(self.state(), before)

    def test_single_changes_are_undone_newest_first(self):
        start = self.state()
        copy_id = self.add(2)
        put = self.client.put(
            f"/copies/{copy_id}",
            json={"condition": "Damaged", "finish": "Nonfoil", "language": "English"},
        )
        self.assertEqual(put.status_code, 200, put.text)
        self.assertEqual(self.client.delete(f"/copies/{copy_id}").status_code, 200)
        deleted, edited, added = self.activity()[:3]
        self.assertEqual(
            [deleted["summary"], edited["summary"], added["summary"]],
            [
                "Deleted Counterspell (LEA #2)",
                "Changed condition of Counterspell (LEA #2)",
                "Added Counterspell (LEA #2)",
            ],
        )
        self.assertEqual(
            edited["blocked_by"],
            "Undo “Deleted Counterspell (LEA #2)” first; it changed the same copies.",
        )
        self.undo(edited, 409)

        for entry in (deleted, edited, added):
            self.undo(entry)

        self.assertEqual(self.state(), start)


class ConflictTests(ActivityTestCase):
    def test_changes_to_other_copies_do_not_block(self):
        box = self.location("Box")
        first, second = self.add(1), self.add(2)
        for copy_id in (first, second):
            self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "location_id": box})
        later, earlier = self.activity()[:2]
        self.assertEqual(earlier["summary"], "Moved Lightning Bolt (LEA #1) to Box")
        # Both moved into the same location; that alone is no conflict.
        self.assertIsNone(earlier["blocked_by"])

        self.undo(earlier)

        with self.session() as session:
            self.assertIsNone(session.get(OwnedCopy, first).location_id)
            self.assertEqual(session.get(OwnedCopy, second).location_id, box)

    def test_copies_of_a_deleted_location_wait_for_the_location(self):
        box = self.location("Box")
        copy_id = self.add(1, location_id=box)
        self.client.post("/copies/bulk-delete", json={"copy_ids": [copy_id]})
        self.client.delete(f"/locations/{box}")
        location_deleted, copy_deleted = self.activity()[:2]

        self.assertEqual(
            copy_deleted["blocked_by"],
            "Undo “Deleted the location Box” first; it changed the same location.",
        )
        self.undo(location_deleted)
        self.undo(copy_deleted)

        with self.session() as session:
            self.assertEqual(session.get(OwnedCopy, copy_id).location_id, box)

    def test_location_name_taken_again_blocks_its_restore(self):
        box = self.location("Box")
        self.client.delete(f"/locations/{box}")
        entry = self.latest()
        self.location("box")

        self.assertEqual(
            self.activity()[0]["blocked_by"],
            "A location named Box exists again. Rename it, then undo.",
        )
        self.undo(entry, 409)

    def test_location_names_with_braces_are_fine(self):
        box = self.location("{copies} box")
        copy_id = self.add(1)

        self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "location_id": box})

        self.assertEqual(
            self.latest()["summary"], "Moved Lightning Bolt (LEA #1) to {copies} box"
        )

    def test_changes_that_change_nothing_are_not_logged(self):
        copy_id = self.add(1)
        self.client.put("/copies/bulk", json={"copy_ids": [copy_id], "condition": "Near Mint"})
        self.client.put(
            f"/copies/{copy_id}",
            json={"condition": "Near Mint", "finish": "Nonfoil", "language": "English"},
        )

        with self.session() as session:
            self.assertEqual(len(session.exec(select(ActivityLog)).all()), 1)

    def test_unknown_activity_is_404(self):
        self.undo({"id": 999}, 404)


if __name__ == "__main__":
    unittest.main()
