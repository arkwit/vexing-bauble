import unittest
from datetime import date

from sqlmodel import select

from models import Location
from test_locations import LocationTestCase


class LoanTestCase(LocationTestCase):
    def lend(self, copy_ids: list[int], borrower: str = "Max", status: int = 200, **body):
        response = self.client.post(
            "/loans", json={"borrower": borrower, "copy_ids": copy_ids, **body}
        )
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def loans(self) -> list[dict]:
        return [
            location
            for location in self.client.get("/locations").json()
            if location["kind"] == "lent"
        ]


class LendTests(LoanTestCase):
    def test_lent_cards_remember_their_way_home(self):
        from_box, from_deck = self.add(self.box), self.add(self.box)
        self.move([from_deck], self.deck)

        loan = self.lend([from_box, from_deck], lent_at="2026-11-20")

        self.assertEqual(
            {key: loan[key] for key in ("name", "kind", "borrower", "lent_at", "storage_type")},
            {"name": "Lent to Max", "kind": "lent", "borrower": "Max",
             "lent_at": "2026-11-20", "storage_type": None},
        )
        # From a deck, a copy keeps the storage location it came from.
        self.assertEqual(self.where(from_box), (loan["id"], self.box))
        self.assertEqual(self.where(from_deck), (loan["id"], self.box))
        self.assertEqual(
            self.client.get("/activity").json()[0]["summary"],
            "Lent 2 copies to Max: Lightning Bolt",
        )

    def test_one_loan_per_borrower_dated_today_by_default(self):
        first = self.lend([self.add(self.box)])
        again = self.lend([self.add(self.box)], borrower=" max ")
        self.assertEqual(
            self.client.get("/activity").json()[0]["summary"],
            "Lent Lightning Bolt (LEA #161) to Max",
        )
        other = self.lend([self.add()], borrower="Ana")

        self.assertEqual(again["id"], first["id"])
        self.assertEqual(first["lent_at"], date.today().isoformat())
        self.assertEqual(sorted(loan["name"] for loan in self.loans()), ["Lent to Ana", "Lent to Max"])
        self.assertNotEqual(other["id"], first["id"])

    def test_a_taken_name_gets_a_number(self):
        self.location("Lent to Max")

        loan = self.lend([self.add(self.box)])

        self.assertEqual(loan["name"], "Lent to Max (2)")

    def test_numbered_names_stay_within_80_characters(self):
        borrower = "M" * 72
        self.location(f"Lent to {borrower}")

        loan = self.lend([self.add(self.box)], borrower=borrower)

        self.assertEqual(loan["name"], f"Lent to {'M' * 68} (2)")

    def test_one_open_loan_per_borrower_also_when_editing(self):
        self.lend([self.add(self.box)])
        ana = self.lend([self.add(self.box)], borrower="Ana")

        renamed = self.client.put(
            f"/locations/{ana['id']}",
            json={"name": ana["name"], "color": ana["color"], "borrower": "MAX"},
        )
        created = self.client.post(
            "/locations", json={"name": "Max again", "kind": "lent", "borrower": "max"}
        )

        self.assertEqual(renamed.status_code, 409, renamed.text)
        self.assertEqual(
            renamed.json()["detail"], "Max has an open loan already: Lent to Max."
        )
        self.assertEqual(created.status_code, 409, created.text)

    def test_borrower_and_copies_are_required(self):
        self.lend([self.add()], borrower="  ", status=422)
        self.lend([999], status=404)
        self.lend([], status=422)

    def test_undoing_a_new_loan_removes_it(self):
        copy_id = self.add(self.box)
        self.lend([copy_id])

        self.undo_latest()

        self.assertEqual(self.where(copy_id), (self.box, None))
        self.assertEqual(self.loans(), [])

    def test_a_loan_with_new_copies_stays_until_they_are_undone(self):
        loan = self.lend([self.add(self.box)])
        self.add(loan["id"])

        lend = self.client.get("/activity").json()[1]

        self.assertEqual(
            lend["blocked_by"],
            "Undo “Added Lightning Bolt (LEA #161)” first; it changed the same location.",
        )
        self.undo_latest()
        self.undo_latest()
        self.assertEqual(self.loans(), [])


class ReturnTests(LoanTestCase):
    def test_returned_cards_go_home_and_the_loan_ends(self):
        from_box, from_nowhere = self.add(self.box), self.add()
        loan = self.lend([from_box, from_nowhere], lent_at="2026-11-20")
        before = self.state()

        response = self.client.post(f"/locations/{loan['id']}/return")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json()["message"],
            "Max returned 2 copies (1 copy back in storage, 1 copy now unassigned)",
        )
        self.assertEqual(self.where(from_box), (self.box, None))
        self.assertEqual(self.where(from_nowhere), (None, None))
        self.assertEqual(self.loans(), [])
        latest = self.client.get("/activity").json()[0]
        self.assertEqual(latest["action"], "loan_return")
        self.assertEqual(
            latest["undo_effect"],
            "Recreates the loan Lent to Max and puts 2 copies back as they were.",
        )

        # Lent again, with the date it had.
        self.undo_latest()
        self.assertEqual(self.state(), before)
        self.assertEqual(self.loans()[0]["lent_at"], "2026-11-20")

    def test_undoing_a_return_waits_for_another_loan_to_the_borrower(self):
        loan = self.lend([self.add(self.box)])
        self.client.put(
            f"/locations/{loan['id']}", json={"name": "Max (Friday)", "color": loan["color"]}
        )
        self.client.post(f"/locations/{loan['id']}/return")
        self.lend([self.add(self.box)], borrower="MAX")

        returned = next(
            entry for entry in self.client.get("/activity").json()
            if entry["action"] == "loan_return"
        )

        self.assertEqual(
            returned["blocked_by"],
            "MAX has another open loan, Lent to MAX. Mark it as returned, then undo.",
        )

    def test_only_loans_can_be_returned(self):
        response = self.client.post(f"/locations/{self.box}/return")
        self.assertEqual(response.status_code, 422, response.text)

    def test_loans_keep_borrower_and_date_through_the_location_dialog(self):
        loan = self.lend([self.add(self.box)], lent_at="2026-11-20")

        renamed = self.client.put(
            f"/locations/{loan['id']}",
            json={"name": "Max (Friday)", "color": "#d4a246", "storage_type": "binder",
                  "cover_printing_id": None},
        )

        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(
            {key: renamed.json()[key] for key in ("name", "borrower", "lent_at", "storage_type")},
            {"name": "Max (Friday)", "borrower": "Max", "lent_at": "2026-11-20",
             "storage_type": None},
        )
        with self.session() as session:
            self.assertEqual(session.get(Location, loan["id"]).lent_at, date(2026, 11, 20))


if __name__ == "__main__":
    unittest.main()
