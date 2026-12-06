import asyncio
import gzip
import hashlib
import json
import logging
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, NamedTuple

import httpx
from sqlalchemy import bindparam, insert, update
from sqlmodel import Session, col, func, select

import price_history
from database import engine
from models import Card, Printing, ScryfallCatalogState
from services.pricing import PRICE_DATA_VERSION, euro_prices_from_scryfall

BASE_URL = "https://api.scryfall.com"
# Raise it (or PRICE_DATA_VERSION in services/pricing.py) whenever a sync
# takes something else from Scryfall's data: the next sync then writes every
# printing anew instead of skipping the lines it has seen (catalog_line_hash).
# 2: the Cardmarket ID, for the trade list's TCG PowerTools export.
FILTER_DATA_VERSION = 2
HEADERS = {"User-Agent": "Vexing-Bauble/0.2", "Accept": "application/json"}
# Below uvicorn's logger, which the server prints at INFO: how long a sync
# took then shows in the console (and on the Raspberry Pi in its journal).
# Configuring logging for the whole app at INFO would make SQLAlchemy print
# every statement; in the tests, uvicorn's logger prints warnings only.
logger = logging.getLogger("uvicorn.error.catalog")

CARD_FILTER_FIELDS = (
    "colors",
    "color_identity",
    "cmc",
    "mana_value",
    "mana_cost",
    "power",
    "toughness",
    "loyalty",
    "defense",
    "hand_modifier",
    "life_modifier",
    "keywords",
    "legalities",
    "produced_mana",
    "reserved",
    "game_changer",
    "color_indicator",
    "edhrec_rank",
    "penny_rank",
    "card_faces",
)
CARD_FACE_FILTER_FIELDS = (
    "name",
    "mana_cost",
    "type_line",
    "oracle_text",
    "colors",
    "color_indicator",
    "power",
    "toughness",
    "loyalty",
    "defense",
)
PRINTING_FILTER_FIELDS = (
    "artist",
    "lang",
    "set",
    "set_name",
    "collector_number",
    "rarity",
    "released_at",
    "finishes",
    "frame",
    "border_color",
    "layout",
    "watermark",
    "flavor_text",
    "promo_types",
    "games",
    "set_type",
    "illustration_id",
    "artist_ids",
    "security_stamp",
    "frame_effects",
    "image_status",
    "full_art",
    "textless",
    "oversized",
    "promo",
    "digital",
    "reprint",
    "variation",
    "booster",
    "story_spotlight",
    "content_warning",
    "flavor_name",
    "prices",
    # Cardmarket's product, which TCG PowerTools matches a row by.
    "cardmarket_id",
)


def _pick_filter_fields(
    card_data: dict[str, Any], fields: tuple[str, ...]
) -> dict[str, Any]:
    return {field: card_data[field] for field in fields if field in card_data}


def card_filter_data(card_data: dict[str, Any]) -> dict[str, Any]:
    filter_data = _pick_filter_fields(card_data, CARD_FILTER_FIELDS)
    if "card_faces" in filter_data:
        filter_data["card_faces"] = [
            _pick_filter_fields(face, CARD_FACE_FILTER_FIELDS)
            for face in filter_data["card_faces"]
        ]
    return filter_data


def printing_filter_data(card_data: dict[str, Any]) -> dict[str, Any]:
    filter_data = _pick_filter_fields(card_data, PRINTING_FILTER_FIELDS)
    # Double-faced cards have an image per face instead of one for the card;
    # printing proxies needs to know (proxies.py).
    if not card_data.get("image_uris"):
        face_images = sum(
            1 for face in card_data.get("card_faces") or [] if face.get("image_uris")
        )
        if face_images:
            filter_data["face_images"] = face_images
    return filter_data


def oracle_identity(card_data: dict[str, Any]) -> dict[str, Any] | None:
    """Return the part of a Scryfall card object that carries its Oracle ID.

    Reversible cards (two front faces) have no top-level oracle_id; each face
    carries one instead, so the first such face stands in for the card.
    """
    if card_data.get("oracle_id"):
        return card_data
    for face in card_data.get("card_faces") or []:
        if face.get("oracle_id"):
            return face
    return None


_catalog_status: dict[str, Any] = {
    "status": "missing",
    "message": "The local card catalog has not been downloaded yet.",
}


def get_catalog_status() -> dict[str, Any]:
    return dict(_catalog_status)


def mark_catalog_sync_starting() -> None:
    if _catalog_status.get("status") == "ready":
        _set_catalog_status(
            "ready",
            "Refreshing the local card catalog in the background.",
            updated_at=_catalog_status.get("updated_at"),
            card_count=_catalog_status.get("card_count"),
            refreshing=True,
        )
    else:
        _set_catalog_status(
            "checking", "Checking Scryfall catalog version."
        )


def _set_catalog_status(
    status: str, message: str, **details: Any
) -> None:
    _catalog_status.clear()
    _catalog_status.update(
        {"status": status, "message": message, **details}
    )


def initialize_catalog_status() -> bool:
    with Session(engine) as session:
        saved_state = session.get(ScryfallCatalogState, 1)
        card_count = session.exec(select(func.count(Card.id))).one()

    if saved_state and card_count > 0:
        _set_catalog_status(
            "ready",
            "Local card catalog is ready.",
            updated_at=saved_state.bulk_updated_at,
            card_count=card_count,
            refreshing=False,
        )
        return True

    _set_catalog_status(
        "missing",
        "The local card catalog has not been downloaded yet.",
    )
    return False


def _image_uri(card_data: dict[str, Any], size: str = "normal") -> str | None:
    image_uris = card_data.get("image_uris") or {}
    if not image_uris:
        faces = card_data.get("card_faces") or []
        if faces:
            image_uris = faces[0].get("image_uris") or {}
    return image_uris.get(size)


def _latest_card_values(card_data: dict[str, Any]) -> dict[str, Any]:
    """A card's columns as its latest printing gives them."""
    return {
        "name": card_data["name"],
        "mana_cost": card_data.get("mana_cost"),
        "type_line": card_data.get("type_line"),
        "oracle_text": card_data.get("oracle_text"),
        "filter_data": card_filter_data(card_data),
        "latest_scryfall_id": card_data["id"],
        "latest_set_code": card_data.get("set"),
        "latest_set_name": card_data.get("set_name"),
        "latest_collector_number": card_data.get("collector_number"),
        "latest_rarity": card_data.get("rarity"),
        "latest_released_at": card_data.get("released_at") or None,
        "latest_finishes": ",".join(card_data.get("finishes") or []),
    }


def _latest_key(values: dict[str, Any]) -> tuple[str, str, str]:
    """Orders a card's printings by release, then set and number: the card
    takes its data from the last."""
    return (
        values.get("latest_released_at") or "",
        values.get("latest_set_code") or "",
        values.get("latest_collector_number") or "",
    )


def _printing_values(card_data: dict[str, Any]) -> dict[str, Any]:
    """A printing's columns that each sync writes anew."""
    return {
        "set_name": card_data.get("set_name"),
        "released_at": card_data.get("released_at"),
        "rarity": card_data.get("rarity"),
        "image_uri": _image_uri(card_data),
        "small_image_uri": _image_uri(card_data, "small"),
        "art_crop_uri": _image_uri(card_data, "art_crop"),
        "finish_options": ",".join(card_data.get("finishes") or []),
        "language": card_data.get("lang"),
        "filter_data": printing_filter_data(card_data),
        **euro_prices_from_scryfall(card_data),
    }


def _upsert_catalog_batch(
    card_data_batch: list[dict[str, Any]],
    line_hashes: dict[str, bytes] | None = None,
) -> None:
    """Writes cards and printings from Scryfall's data; line_hashes holds
    each printing's catalog_line_hash, by Scryfall ID.

    Plain SQL rather than ORM objects (PERFORMANCE.md, P7): loading every
    printing and setting each column through SQLModel took most of a sync.
    A printing keeps the card, set and number it was created with; a card
    takes its columns from its latest printing (_latest_key).
    """
    card_data_batch = [
        card_data
        for card_data in card_data_batch
        if card_data.get("oracle_id") and card_data.get("id")
    ]
    if not card_data_batch:
        return
    cards = Card.__table__
    printings = Printing.__table__
    line_hashes = line_hashes or {}

    with Session(engine) as session:
        connection = session.connection()
        oracle_ids = {card_data["oracle_id"] for card_data in card_data_batch}
        # Per card: its ID (None while new) and the columns it gets.
        card_ids: dict[str, int | None] = {}
        latest: dict[str, dict[str, Any]] = {}
        for row in connection.execute(
            select(
                cards.c.id,
                cards.c.oracle_id,
                cards.c.latest_released_at,
                cards.c.latest_set_code,
                cards.c.latest_collector_number,
            ).where(cards.c.oracle_id.in_(oracle_ids))
        ):
            card_ids[row.oracle_id] = row.id
            latest[row.oracle_id] = dict(row._mapping)
        # Ordered as they first appear, as the ORM inserted new cards.
        changed_cards: dict[str, None] = {}
        for card_data in card_data_batch:
            oracle_id = card_data["oracle_id"]
            card_ids.setdefault(oracle_id, None)
            values = _latest_card_values(card_data)
            if oracle_id in latest and _latest_key(values) < _latest_key(latest[oracle_id]):
                continue
            latest[oracle_id] = values
            changed_cards[oracle_id] = None

        new_cards = [oracle_id for oracle_id in changed_cards if card_ids[oracle_id] is None]
        if new_cards:
            connection.execute(
                insert(cards),
                [{"oracle_id": oracle_id, **latest[oracle_id]} for oracle_id in new_cards],
            )
            for row in connection.execute(
                select(cards.c.id, cards.c.oracle_id).where(cards.c.oracle_id.in_(new_cards))
            ):
                card_ids[row.oracle_id] = row.id
        inserted = set(new_cards)
        updated_cards = [oracle_id for oracle_id in changed_cards if oracle_id not in inserted]
        if updated_cards:
            connection.execute(
                update(cards).where(cards.c.id == bindparam("card_id")),
                [
                    {"card_id": card_ids[oracle_id], **latest[oracle_id]}
                    for oracle_id in updated_cards
                ],
            )

        printing_ids = dict(
            connection.execute(
                select(printings.c.scryfall_id, printings.c.id).where(
                    printings.c.scryfall_id.in_(
                        [card_data["id"] for card_data in card_data_batch]
                    )
                )
            ).all()
        )
        inserts, updates = [], []
        for card_data in card_data_batch:
            scryfall_id = card_data["id"]
            values = _printing_values(card_data)
            values["catalog_line_hash"] = line_hashes.get(scryfall_id)
            if scryfall_id in printing_ids:
                updates.append({"printing_id": printing_ids[scryfall_id], **values})
            else:
                inserts.append(
                    {
                        "card_id": card_ids[card_data["oracle_id"]],
                        "scryfall_id": scryfall_id,
                        "set_code": card_data["set"],
                        "collector_number": card_data["collector_number"],
                        **values,
                    }
                )
        if inserts:
            connection.execute(insert(printings), inserts)
        if updates:
            connection.execute(
                update(printings).where(printings.c.id == bindparam("printing_id")), updates
            )
        session.commit()


class IndexResult(NamedTuple):
    printings: int  # lines of Scryfall's file, each a printing
    changed: int  # of them changed since the last sync, and written
    writing: float  # seconds spent writing them


def _line_hash(line: bytes) -> bytes:
    return hashlib.blake2b(line, digest_size=16).digest()


def _known_line_hashes() -> set[bytes]:
    """The lines written at earlier syncs, by their hash."""
    with Session(engine) as session:
        return set(
            session.exec(
                select(Printing.catalog_line_hash).where(
                    col(Printing.catalog_line_hash).is_not(None)
                )
            ).all()
        )


def _index_catalog_archive(
    archive_path: Path, stop: threading.Event, known: set[bytes]
) -> IndexResult:
    """Parse the downloaded bulk file and upsert it in batches.

    Runs in a worker thread: parsing and writing ~120k printings takes minutes
    and would block the event loop. Returns early once `stop` is set.

    A line whose hash is in `known` is the same as at an earlier sync, so its
    printing and card are as it left them: it is neither parsed nor written
    (PERFORMANCE.md, P7). Most of Scryfall's daily changes are prices.
    """
    printings = changed = 0
    writing = 0.0
    batch: list[dict[str, Any]] = []
    line_hashes: dict[str, bytes] = {}

    def upsert() -> None:
        nonlocal changed, writing
        started = time.perf_counter()
        _upsert_catalog_batch(batch, line_hashes)
        writing += time.perf_counter() - started
        changed += len(batch)
        batch.clear()
        line_hashes.clear()

    with gzip.open(archive_path, "rb") as source:
        for line in source:
            if stop.is_set():
                return IndexResult(printings, changed, writing)
            line_hash = _line_hash(line)
            if line_hash in known:
                printings += 1
                continue
            card_data = json.loads(line)
            if not isinstance(card_data, dict):
                continue
            printings += 1
            # As _upsert_catalog_batch skips them: no printing to keep the
            # hash on, so they are read anew each time (some 90 lines).
            if not card_data.get("oracle_id") or not card_data.get("id"):
                continue
            batch.append(card_data)
            line_hashes[card_data["id"]] = line_hash
            if len(batch) == 500:
                upsert()

    if batch and not stop.is_set():
        upsert()
    return IndexResult(printings, changed, writing)


async def _index_catalog_in_thread(archive_path: Path, known: set[bytes]) -> IndexResult:
    stop = threading.Event()
    indexing = asyncio.ensure_future(
        asyncio.to_thread(_index_catalog_archive, archive_path, stop, known)
    )
    try:
        return await asyncio.shield(indexing)
    except asyncio.CancelledError:
        # Cancelling the task does not stop the thread. Ask it to stop after
        # the current batch and wait, so the archive is closed before the
        # temporary directory is deleted.
        stop.set()
        await asyncio.wait({indexing})
        raise


def _record_prices(bulk_updated_at: str) -> None:
    """The day's prices of your printings and the collection's value (AP 6.1).
    A failure is logged, not raised: the catalog itself is fine."""
    try:
        with Session(engine) as session:
            price_history.record_prices(session, price_history.price_day(bulk_updated_at))
            session.commit()
    except Exception:
        logger.exception("Could not record the day's prices.")


async def sync_scryfall_catalog() -> None:
    cached_catalog = False

    try:
        with Session(engine) as session:
            saved_state = session.get(ScryfallCatalogState, 1)
            card_count = session.exec(select(func.count(Card.id))).one()
            cached_catalog = bool(saved_state and card_count > 0)
            if cached_catalog:
                _set_catalog_status(
                    "ready",
                    "Local card catalog is ready.",
                    updated_at=saved_state.bulk_updated_at,
                    card_count=card_count,
                    refreshing=True,
                )
            else:
                _set_catalog_status(
                    "checking", "Checking Scryfall catalog version."
                )

        timeout = httpx.Timeout(300.0, connect=15.0)
        async with httpx.AsyncClient(
            headers=HEADERS, timeout=timeout
        ) as client:
            response = await client.get(f"{BASE_URL}/bulk-data")
            response.raise_for_status()
            bulk_items = response.json().get("data", [])
            bulk_data = next(
                (
                    item
                    for item in bulk_items
                    if item.get("type") == "default_cards"
                ),
                None,
            )
            if not bulk_data:
                raise ValueError("Scryfall did not provide the default cards catalog.")

            bulk_updated_at = bulk_data.get("updated_at")
            download_uri = (
                bulk_data.get("jsonl_download_uri")
                or bulk_data.get("download_uri")
            )
            if not bulk_updated_at or not download_uri:
                raise ValueError("Scryfall catalog metadata is incomplete.")

            if (
                saved_state
                and saved_state.bulk_updated_at == bulk_updated_at
                and saved_state.price_data_version >= PRICE_DATA_VERSION
                and saved_state.filter_data_version >= FILTER_DATA_VERSION
                and card_count > 0
            ):
                await asyncio.to_thread(_record_prices, bulk_updated_at)
                _set_catalog_status(
                    "ready",
                    "Local card catalog is up to date.",
                    updated_at=bulk_updated_at,
                    card_count=card_count,
                    refreshing=False,
                )
                return

            if cached_catalog:
                _set_catalog_status(
                    "ready",
                    "Refreshing the local card catalog in the background.",
                    updated_at=saved_state.bulk_updated_at,
                    card_count=card_count,
                    refreshing=True,
                )
            else:
                _set_catalog_status(
                    "downloading",
                    "Downloading the Scryfall card catalog for local search.",
                )
            started = time.perf_counter()
            with tempfile.TemporaryDirectory(
                prefix="vexing-bauble-catalog-", ignore_cleanup_errors=True
            ) as temporary_directory:
                archive_path = Path(temporary_directory) / "default-cards.jsonl.gz"
                async with client.stream("GET", download_uri) as download:
                    download.raise_for_status()
                    with archive_path.open("wb") as archive:
                        async for chunk in download.aiter_raw():
                            archive.write(chunk)
                downloaded = time.perf_counter()
                archive_size = archive_path.stat().st_size

                if not cached_catalog:
                    _set_catalog_status(
                        "indexing",
                        "Indexing cards and printings in the local database.",
                    )
                # Lines seen before are skipped, unless this code takes more
                # from them than the code that wrote them (a version raised).
                current = (
                    saved_state is not None
                    and saved_state.price_data_version >= PRICE_DATA_VERSION
                    and saved_state.filter_data_version >= FILTER_DATA_VERSION
                )
                known = await asyncio.to_thread(_known_line_hashes) if current else set()
                result = await _index_catalog_in_thread(archive_path, known)
                indexed = time.perf_counter()

            with Session(engine) as session:
                state = session.get(ScryfallCatalogState, 1)
                if state is None:
                    state = ScryfallCatalogState(
                        id=1,
                        bulk_updated_at=bulk_updated_at,
                        price_data_version=PRICE_DATA_VERSION,
                        filter_data_version=FILTER_DATA_VERSION,
                    )
                else:
                    state.bulk_updated_at = bulk_updated_at
                    state.price_data_version = PRICE_DATA_VERSION
                    state.filter_data_version = FILTER_DATA_VERSION
                session.add(state)
                session.commit()
                card_count = session.exec(
                    select(func.count(Card.id))
                ).one()
            await asyncio.to_thread(_record_prices, bulk_updated_at)
            # PERFORMANCE.md, P7: where the time of a sync goes.
            logger.info(
                "Catalog sync: %d printings, %d of them changed, in %.0f s: "
                "download %.0f s (%.0f MB), reading %.0f s, writing %.0f s, "
                "prices %.0f s.",
                result.printings,
                result.changed,
                time.perf_counter() - started,
                downloaded - started,
                archive_size / 1_000_000,
                indexed - downloaded - result.writing,
                result.writing,
                time.perf_counter() - indexed,
            )

            _set_catalog_status(
                "ready",
                "Local card catalog is ready.",
                updated_at=bulk_updated_at,
                card_count=card_count,
                printings_processed=result.printings,
                refreshing=False,
            )
    # Any failure must end in a final status: the frontend keeps polling while
    # the status is checking/downloading/indexing or refreshing. Truncated
    # archives raise EOFError and bad prices decimal.InvalidOperation, for
    # example. Cancellation (a BaseException) still propagates.
    except Exception as error:
        logger.exception("Could not synchronize the Scryfall card catalog.")
        if cached_catalog:
            _set_catalog_status(
                "ready",
                "Local catalog is available, but its update failed.",
                updated_at=saved_state.bulk_updated_at,
                card_count=card_count,
                error=str(error),
                refreshing=False,
            )
        else:
            _set_catalog_status(
                "error",
                "Could not synchronize the Scryfall card catalog.",
                error=str(error),
            )
