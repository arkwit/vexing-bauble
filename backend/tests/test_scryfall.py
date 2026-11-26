import unittest
from unittest.mock import AsyncMock, patch

import httpx

import services.scryfall as scryfall


def mock_client_factory(handler):
    """Replace httpx.AsyncClient so requests go to `handler` instead of Scryfall."""
    real_client = httpx.AsyncClient

    def factory(**kwargs):
        return real_client(transport=httpx.MockTransport(handler), **kwargs)

    return factory


class GetCardsByIdsTests(unittest.IsolatedAsyncioTestCase):
    async def fetch(self, handler, scryfall_ids):
        with (
            patch.object(scryfall.httpx, "AsyncClient", mock_client_factory(handler)),
            patch.object(scryfall.asyncio, "sleep", new_callable=AsyncMock) as sleep,
        ):
            result = await scryfall.get_cards_by_ids(scryfall_ids)
        return result, sleep

    async def test_rate_limited_batch_is_retried_after_retry_after(self):
        responses = [
            httpx.Response(429, headers={"Retry-After": "3"}),
            httpx.Response(200, json={"data": [{"id": "a"}], "not_found": []}),
        ]

        (cards, not_found), sleep = await self.fetch(
            lambda request: responses.pop(0), ["a"]
        )

        self.assertEqual(cards, [{"id": "a"}])
        self.assertEqual(not_found, [])
        sleep.assert_awaited_once_with(3.0)

    async def test_gives_up_after_the_retry_limit(self):
        calls = []

        def always_rate_limited(request):
            calls.append(request)
            return httpx.Response(429)

        with self.assertRaises(httpx.HTTPStatusError):
            await self.fetch(always_rate_limited, ["a"])
        self.assertEqual(len(calls), scryfall.COLLECTION_RATE_LIMIT_RETRIES + 1)

    async def test_batches_of_75_are_spaced_out(self):
        requested_batches = []

        def handler(request):
            identifiers = httpx.Response(200, content=request.content).json()[
                "identifiers"
            ]
            requested_batches.append(len(identifiers))
            return httpx.Response(200, json={"data": [], "not_found": []})

        _, sleep = await self.fetch(handler, [str(i) for i in range(160)])

        self.assertEqual(requested_batches, [75, 75, 10])
        self.assertEqual(sleep.await_count, 2)

    async def test_no_request_without_ids(self):
        def handler(request):
            raise AssertionError("No request expected.")

        (cards, not_found), _ = await self.fetch(handler, [])

        self.assertEqual((cards, not_found), ([], []))


if __name__ == "__main__":
    unittest.main()
