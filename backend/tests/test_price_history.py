import asyncio
import unittest
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import httpx
from sqlmodel import select

import main
import price_history
import services.scryfall_catalog as scryfall_catalog
from models import Card, CollectionValue, OwnedCopy, PriceSnapshot, Printing, ScryfallCatalogState
from services.pricing import PRICE_DATA_VERSION
from support import ApiTestCase, DatabaseTestCase

# Before support patches it to fail: the sync test talks to a fake Scryfall.
REAL_SEND = httpx.AsyncClient.send

NOV_1, NOV_20, NOV_27, NOV_28 = (date(2026, 11, day) for day in (1, 20, 27, 28))


class PriceHistoryTestCase(ApiTestCase):
    def setUp(self):
        super().setUp()
        with self.session() as session:
            bolt = Card(oracle_id="oracle-bolt", name="Lightning Bolt")
            ring = Card(oracle_id="oracle-ring", name="Sol Ring")
            tutor = Card(oracle_id="oracle-tutor", name="Demonic Tutor")
            session.add_all([bolt, ring, tutor])
            session.flush()
            session.add_all([
                Printing(id=1, card_id=bolt.id, scryfall_id="bolt", set_code="lea",
                         collector_number="161", image_uri="bolt.jpg"),
                Printing(id=2, card_id=ring.id, scryfall_id="ring", set_code="c21",
                         collector_number="263"),
                # Not owned: no prices kept.
                Printing(id=3, card_id=tutor.id, scryfall_id="tutor", set_code="lea",
                         collector_number="106"),
            ])
            session.commit()
        for finish in ("Nonfoil", "Nonfoil", "Foil", "Paper/Proxy"):
            self.add(1, finish)
        self.add(2, "Nonfoil")

    def add(self, printing_id: int, finish: str) -> None:
        response = self.client.post(f"/printings/{printing_id}/copies", json={
            "printing_id": printing_id, "condition": "Near Mint", "finish": finish,
            "language": "English", "purchase_price": "1"})
        self.assertEqual(response.status_code, 200, response.text)

    def day(self, day: date, **prices) -> None:
        """The catalog's prices on `day`, e.g. bolt=(1.5, 4) for nonfoil, foil."""
        with self.session() as session:
            for name, printing_id in (("bolt", 1), ("ring", 2), ("tutor", 3)):
                printing = session.get(Printing, printing_id)
                eur, foil = prices.get(name, (None, None))
                printing.eur_price = None if eur is None else Decimal(str(eur))
                printing.eur_foil_price = None if foil is None else Decimal(str(foil))
                session.add(printing)
            price_history.record_prices(session, day)
            session.commit()


class RecordTests(PriceHistoryTestCase):
    def test_a_day_keeps_the_prices_of_your_printings_and_the_collection_value(self):
        # Sol Ring has no price: one copy without one.
        self.day(NOV_28, bolt=(1.5, 4), tutor=(300, None))

        self.assertEqual(
            self.client.get("/prices/collection").json(),
            # 2 × 1.50 + 4 + a proxy at 0.
            [{"day": "2026-11-28", "value": 7.0, "copies": 5, "unpriced": 1}],
        )
        with self.session() as session:
            self.assertEqual(
                sorted(
                    (row.printing_id, row.eur_price, row.eur_foil_price)
                    for row in session.exec(select(PriceSnapshot)).all()
                ),
                [(1, Decimal("1.5"), Decimal("4")), (2, None, None)],
            )

    def test_the_same_day_again_keeps_one_row_with_the_copies_now(self):
        self.day(NOV_28, bolt=(1.5, 4))
        self.add(1, "Nonfoil")
        self.day(NOV_28, bolt=(2, 4))

        self.assertEqual(
            self.client.get("/prices/collection").json(),
            [{"day": "2026-11-28", "value": 10.0, "copies": 6, "unpriced": 1}],
        )
        self.assertEqual(
            self.client.get("/prices/printings/1").json(),
            [{"day": "2026-11-28", "eur": 2.0, "eur_foil": 4.0, "eur_etched": None}],
        )

    def test_the_price_curve_of_a_printing_day_by_day(self):
        self.day(NOV_20, bolt=(1, 3))
        self.day(NOV_27, bolt=(1.25, None))

        self.assertEqual(
            self.client.get("/prices/printings/1").json(),
            [
                {"day": "2026-11-20", "eur": 1.0, "eur_foil": 3.0, "eur_etched": None},
                {"day": "2026-11-27", "eur": 1.25, "eur_foil": None, "eur_etched": None},
            ],
        )
        self.assertEqual(self.client.get("/prices/printings/3").json(), [])
        self.assertEqual(self.client.get("/prices/printings/999").status_code, 404)


class MoverTests(PriceHistoryTestCase):
    def movers(self, days: int) -> dict:
        response = self.client.get("/prices/movers", params={"days": days})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_what_your_copies_gained_and_lost_since_the_day_before(self):
        self.day(NOV_1, bolt=(1, 4), ring=(2, None))
        self.day(NOV_20, bolt=(1, 5), ring=(3, None))
        self.day(NOV_27, bolt=(2, 3), ring=(2.5, None))

        week = self.movers(7)

        self.assertEqual((week["day"], week["since"]), ("2026-11-27", "2026-11-20"))
        # Two nonfoil Bolts gained 1 € each; the proxy is worth nothing ever.
        self.assertEqual(
            [(m["card_name"], m["finish"], m["copies"], m["price_then"], m["price_now"],
              m["total_change"], m["percent"]) for m in week["gainers"]],
            [("Lightning Bolt", "Nonfoil", 2, 1.0, 2.0, 2.0, 100.0)],
        )
        self.assertEqual(
            [(m["card_name"], m["finish"], m["total_change"]) for m in week["losers"]],
            [("Lightning Bolt", "Foil", -2.0), ("Sol Ring", "Nonfoil", -0.5)],
        )
        self.assertEqual(week["gainers"][0]["image_uri"], "bolt.jpg")

    def test_a_short_history_compares_with_its_first_day(self):
        self.day(NOV_20, bolt=(1, 4))
        self.day(NOV_27, bolt=(1.5, 4))

        month = self.movers(30)

        self.assertEqual(month["since"], "2026-11-20")
        self.assertEqual([m["total_change"] for m in month["gainers"]], [1.0])

    def test_without_a_number_of_days_since_the_first_day(self):
        self.day(NOV_1, bolt=(1, 4))
        self.day(NOV_20, bolt=(5, 4))
        self.day(NOV_27, bolt=(2, 4))

        response = self.client.get("/prices/movers")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["since"], "2026-11-01")
        self.assertEqual([m["total_change"] for m in response.json()["gainers"]], [2.0])

    def test_one_day_or_none_has_no_movers(self):
        self.assertEqual(self.movers(7), {"day": None, "since": None, "gainers": [], "losers": []})
        self.day(NOV_27, bolt=(1, 4))
        self.assertEqual(
            self.movers(7), {"day": "2026-11-27", "since": None, "gainers": [], "losers": []}
        )
        self.assertEqual(self.client.get("/prices/movers", params={"days": 0}).status_code, 422)


class CatalogSyncTests(DatabaseTestCase):
    def setUp(self):
        super().setUp()
        status = patch.dict(scryfall_catalog._catalog_status)
        status.start()
        self.addCleanup(status.stop)

    def test_an_up_to_date_catalog_still_records_the_day_of_its_prices(self):
        updated_at = "2026-11-28T09:12:44.512+00:00"
        with self.session() as session:
            card = Card(oracle_id="oracle-bolt", name="Lightning Bolt")
            session.add(card)
            session.flush()
            session.add(Printing(id=1, card_id=card.id, scryfall_id="bolt", set_code="lea",
                                 collector_number="161", eur_price=Decimal("2")))
            session.add(OwnedCopy(printing_id=1, condition="Near Mint", finish="Nonfoil"))
            session.add(ScryfallCatalogState(
                id=1, bulk_updated_at=updated_at, price_data_version=PRICE_DATA_VERSION,
                filter_data_version=scryfall_catalog.FILTER_DATA_VERSION))
            session.commit()

        def scryfall(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"data": [{
                "type": "default_cards", "updated_at": updated_at,
                "download_uri": "https://example.invalid/cards.json"}]})

        real_client = httpx.AsyncClient
        self.patch(httpx.AsyncClient, "send", REAL_SEND)
        self.patch(scryfall_catalog.httpx, "AsyncClient",
                   lambda **kwargs: real_client(transport=httpx.MockTransport(scryfall), **kwargs))
        asyncio.run(scryfall_catalog.sync_scryfall_catalog())

        self.assertEqual(scryfall_catalog.get_catalog_status()["status"], "ready")
        with self.session() as session:
            self.assertEqual(
                [(row.day, row.value, row.copies) for row in session.exec(select(CollectionValue)).all()],
                [(NOV_28, Decimal("2"), 1)],
            )


class RefreshTests(unittest.IsolatedAsyncioTestCase):
    async def test_the_catalog_is_checked_again_while_the_backend_runs(self):
        sleep = AsyncMock(side_effect=[None, None, asyncio.CancelledError()])
        statuses = [{"status": "ready"}, {"status": "missing"}]
        with (
            patch.object(main.asyncio, "sleep", sleep),
            patch.object(main, "get_catalog_status", side_effect=statuses),
            patch.object(main, "start_catalog_sync") as start,
        ):
            with self.assertRaises(asyncio.CancelledError):
                await main.refresh_catalog_regularly()

        # Only a catalog that is there: a missing one waits for the button.
        self.assertEqual(start.call_count, 1)
        self.assertEqual(sleep.await_args_list[0].args, (main.CATALOG_REFRESH_SECONDS,))


if __name__ == "__main__":
    unittest.main()
