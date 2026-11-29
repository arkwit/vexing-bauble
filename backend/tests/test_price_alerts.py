import unittest

from test_price_history import NOV_27, NOV_28, PriceHistoryTestCase


class PriceAlertTests(PriceHistoryTestCase):
    def setUp(self):
        super().setUp()
        # The prices when the alerts are set.
        self.day(NOV_27, bolt=(1.5, 4), ring=(2, None))

    def alert(self, status: int = 201, **body) -> dict:
        response = self.client.post("/alerts", json=body)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def alerts(self, **params) -> list[dict]:
        response = self.client.get("/alerts", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_alerts_fire_with_the_catalog_update_whose_prices_meet_them(self):
        above = self.alert(printing_id=1, finish="Nonfoil", kind="above", threshold=2)
        below = self.alert(printing_id=2, finish="Nonfoil", kind="below", threshold=1)
        change = self.alert(printing_id=1, finish="Foil", kind="change", threshold=50)
        self.assertEqual(
            (change["reference_price"], change["current_price"], change["triggered_day"]),
            (4.0, 4.0, None),
        )

        # Bolt rises to 2.50, the foil one by 62.5 %; Sol Ring is still 1.20.
        self.day(NOV_28, bolt=(2.5, 6.5), ring=(1.2, None))

        found = {alert["id"]: alert for alert in self.alerts()}
        self.assertEqual(
            (found[above["id"]]["triggered_day"], found[above["id"]]["triggered_price"]),
            ("2026-11-28", 2.5),
        )
        self.assertEqual(found[change["id"]]["triggered_price"], 6.5)
        self.assertIsNone(found[below["id"]]["triggered_day"])
        # Fired ones first, then by card.
        self.assertEqual([alert["id"] for alert in self.alerts()], [above["id"], change["id"], below["id"]])
        self.assertEqual(
            (found[above["id"]]["card_name"], found[above["id"]]["set_code"], found[above["id"]]["image_uri"]),
            ("Lightning Bolt", "lea", "bolt.jpg"),
        )

    def test_a_fired_alert_keeps_its_day_until_it_watches_again_or_goes(self):
        change = self.alert(printing_id=1, finish="Nonfoil", kind="change", threshold=10)
        below = self.alert(printing_id=2, finish="Nonfoil", kind="below", threshold=2.5)
        self.day(NOV_28, bolt=(1.2, 4), ring=(2, None))
        self.day(NOV_28, bolt=(1.0, 4), ring=(2, None))
        self.assertEqual(
            [(alert["triggered_day"], alert["triggered_price"]) for alert in self.alerts(printing_id=1)],
            [("2026-11-28", 1.2)],
        )

        # Watching again: from the price now.
        response = self.client.post(f"/alerts/{change['id']}/rearm")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            (response.json()["reference_price"], response.json()["triggered_day"]), (1.0, None)
        )

        self.assertEqual(self.client.delete(f"/alerts/{below['id']}").status_code, 204)
        self.assertEqual([alert["id"] for alert in self.alerts()], [change["id"]])
        self.assertEqual(self.client.delete(f"/alerts/{below['id']}").status_code, 404)
        self.assertEqual(self.client.post("/alerts/999/rearm").status_code, 404)

    def test_a_change_cannot_watch_again_without_a_price_to_start_from(self):
        change = self.alert(printing_id=1, finish="Foil", kind="change", threshold=10)
        self.day(NOV_28, bolt=(1.5, 5), ring=(2, None))
        # The foil price is gone since.
        self.day(NOV_28, bolt=(1.5, None), ring=(2, None))

        response = self.client.post(f"/alerts/{change['id']}/rearm")

        self.assertEqual(response.status_code, 422, response.text)
        [alert] = self.alerts(printing_id=1)
        self.assertEqual((alert["triggered_day"], alert["reference_price"]), ("2026-11-28", 4.0))

    def test_an_alert_needs_a_known_printing_a_finish_and_a_threshold(self):
        self.alert(404, printing_id=999, finish="Nonfoil", kind="above", threshold=1)
        self.alert(422, printing_id=1, finish="Paper/Proxy", kind="above", threshold=1)
        self.alert(422, printing_id=1, finish="Nonfoil", kind="sideways", threshold=1)
        self.alert(422, printing_id=1, finish="Nonfoil", kind="above", threshold=0)
        # A change needs a price to start from: Sol Ring has no foil price.
        self.alert(422, printing_id=2, finish="Foil", kind="change", threshold=10)
        self.assertEqual(self.alerts(), [])


if __name__ == "__main__":
    unittest.main()
