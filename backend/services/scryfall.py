import asyncio
from typing import Any

import httpx

BASE_URL = "https://api.scryfall.com"
HEADERS = {"User-Agent": "Vexing-Bauble/0.2", "Accept": "application/json"}

# Scryfall allows only a few requests per second on /cards/collection and
# answers bursts with HTTP 429, so batches are spaced out and retried.
COLLECTION_REQUEST_INTERVAL_SECONDS = 0.5
COLLECTION_RATE_LIMIT_RETRIES = 3


def _retry_delay_seconds(response: httpx.Response, attempt: int) -> float:
    retry_after = response.headers.get("Retry-After", "")
    if retry_after.isdigit():
        return float(retry_after)
    return float(2**attempt)


async def get_card_by_id(scryfall_id: str):
    """
    Retrieve one specific card printing from Scryfall.
    """

    async with httpx.AsyncClient(headers=HEADERS, timeout=15.0) as client:

        response = await client.get(f"{BASE_URL}/cards/{scryfall_id}")

        response.raise_for_status()

        return response.json()


async def get_cards_by_ids(
    scryfall_ids: list[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    cards: list[dict[str, Any]] = []
    not_found: list[dict[str, Any]] = []

    async with httpx.AsyncClient(headers=HEADERS, timeout=15.0) as client:
        for start in range(0, len(scryfall_ids), 75):
            if start:
                await asyncio.sleep(COLLECTION_REQUEST_INTERVAL_SECONDS)
            batch = scryfall_ids[start : start + 75]
            for attempt in range(COLLECTION_RATE_LIMIT_RETRIES + 1):
                response = await client.post(
                    f"{BASE_URL}/cards/collection",
                    json={
                        "identifiers": [
                            {"id": scryfall_id} for scryfall_id in batch
                        ]
                    },
                )
                if (
                    response.status_code != 429
                    or attempt == COLLECTION_RATE_LIMIT_RETRIES
                ):
                    break
                await asyncio.sleep(_retry_delay_seconds(response, attempt))
            response.raise_for_status()
            result = response.json()
            cards.extend(result.get("data", []))
            not_found.extend(result.get("not_found", []))

    return cards, not_found
