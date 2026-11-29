import unittest

from models import ActivityLog, OwnedCopy
from test_locations import LocationTestCase


class TradeTests(LocationTestCase):
    def mark(self, copy_ids: list[int], for_trade: bool = True) -> None:
        response = self.client.put("/copies/bulk", json={"copy_ids": copy_ids, "for_trade": for_trade})
        self.assertEqual(response.status_code, 200, response.text)

    def latest(self) -> dict:
        return self.client.get("/activity").json()[0]

    def test_copies_are_marked_for_trade_and_back_with_undo(self):
        first, second = self.add(self.box), self.add(self.box)
        self.assertFalse(self.client.get("/copies").json()[0]["for_trade"])

        self.mark([first, second])

        self.assertEqual(
            [copy["for_trade"] for copy in self.client.get("/copies").json()], [True, True]
        )
        self.assertEqual(
            self.latest()["summary"], "Marked 2 copies for trade: Lightning Bolt"
        )
        self.mark([first], for_trade=False)
        self.assertEqual(self.latest()["summary"], "Took Lightning Bolt (LEA #161) off the trade list")
        self.undo_latest()
        self.assertTrue(all(copy["for_trade"] for copy in self.client.get("/copies").json()))
        # The collection shows the mark too.
        [card] = self.client.get("/collection").json()
        self.assertEqual([copy["for_trade"] for copy in card["printings"][0]["copies"]], [True, True])

    def test_sold_copies_go_and_come_back_with_undo(self):
        sold, kept = self.add(self.box), self.add(self.binder)
        self.mark([sold])
        before = self.state()

        response = self.client.post("/copies/sell", json={"copy_ids": [sold]})

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([copy["id"] for copy in self.client.get("/copies").json()], [kept])
        latest = self.latest()
        self.assertEqual(
            (latest["action"], latest["summary"], latest["undo_effect"]),
            ("sell", "Sold Lightning Bolt (LEA #161)", "Restores 1 copy."),
        )
        self.undo_latest()
        self.assertEqual(self.state()[:1], before[:1])
        self.assertEqual(self.client.post("/copies/sell", json={"copy_ids": [999]}).status_code, 404)

    def test_copies_deleted_before_the_trade_mark_existed_come_back_unmarked(self):
        copy_id = self.add(self.box)
        self.client.post("/copies/bulk-delete", json={"copy_ids": [copy_id]})
        # As logged by an older version: no for_trade in the row.
        with self.session() as session:
            entry = session.get(ActivityLog, self.latest()["id"])
            entry.payload = {
                **entry.payload,
                "deleted": [
                    {key: value for key, value in row.items() if key != "for_trade"}
                    for row in entry.payload["deleted"]
                ],
            }
            session.add(entry)
            session.commit()

        self.undo_latest()

        with self.session() as session:
            self.assertFalse(session.get(OwnedCopy, copy_id).for_trade)


if __name__ == "__main__":
    unittest.main()
