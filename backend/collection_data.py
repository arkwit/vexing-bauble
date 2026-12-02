"""The whole collection for the frontend, GET /collection (PERFORMANCE.md, P2).

The frontend loads it with every page and after changes, so it is built from
the columns it needs, without ORM objects or validation, and kept in memory
until the database changes (database.data_version()). The tests check it
against CardCollectionRead.

Its filter_data is slimmed without losing anything the filters and the
Scryfall search read (app/card-filters.ts, app/scryfall-search.ts); the
database keeps Scryfall's fields as they are. A test checks that the slimmed
data finds the same cards (app/collection-data.test.ts).
"""

import json
import secrets
import threading
from datetime import date
from decimal import Decimal
from typing import Any, Callable
from weakref import WeakKeyDictionary

from sqlalchemy import Engine, Text, type_coerce
from sqlmodel import Session, col, select

from database import data_version
from models import Card, OwnedCopy, Printing

# Always in Scryfall's data and nearly always false: left out when false, and
# the frontend reads a missing one as false.
CARD_FLAGS = ("reserved", "game_changer")
PRINTING_FLAGS = (
    "booster",
    "digital",
    "full_art",
    "oversized",
    "promo",
    "reprint",
    "story_spotlight",
    "textless",
    "variation",
)
# The same as the printing's own set_code, set_name, rarity and
# collector_number, which /collection sends anyway; artist_ids is read nowhere.
PRINTING_LEFT_OUT = ("artist_ids", "collector_number", "rarity", "set", "set_name")
# The prices the filters (eur, eur_foil, eur_etched) and the search (usd) read.
PRICES_READ = ("eur", "eur_foil", "eur_etched", "usd")


def slim_card_filter_data(data: dict[str, Any] | None) -> dict[str, Any] | None:
    if not data:
        return data
    slim = {}
    for key, value in data.items():
        if key in CARD_FLAGS and value is False:
            continue
        if key == "legalities" and isinstance(value, dict):
            value = group_legalities(value)
        slim[key] = value
    return slim


def group_legalities(legalities: dict[str, str]) -> dict[str, list[str]]:
    """{"commander": "legal", "standard": "not_legal", ...} as
    {"legal": ["commander", ...], "not_legal": ["standard", ...]}: a third of
    the size, and a format Scryfall does not list stays unlisted."""
    grouped: dict[str, list[str]] = {}
    for format_name, status in legalities.items():
        grouped.setdefault(status, []).append(format_name)
    return grouped


def slim_printing_filter_data(data: dict[str, Any] | None) -> dict[str, Any] | None:
    if not data:
        return data
    slim = {}
    for key, value in data.items():
        if key in PRINTING_LEFT_OUT or (key in PRINTING_FLAGS and value is False):
            continue
        if key == "prices" and isinstance(value, dict):
            value = {
                name: price
                for name, price in value.items()
                if name in PRICES_READ and price is not None
            }
        slim[key] = value
    return slim


def _encode(value: Any) -> str:
    # As FastAPI writes them: Decimal("0.3600000000") as "0.3600000000".
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError(f"{type(value).__name__} cannot be written as JSON.")


# The same settings as FastAPI's JSONResponse. One encoder for all calls:
# json.dumps() with settings builds a new one each time, which costs more
# than encoding a copy.
_json = json.JSONEncoder(
    default=_encode,
    ensure_ascii=False,
    allow_nan=False,
    separators=(",", ":"),
).encode


def _head(fields: dict[str, Any]) -> str:
    """The object without its closing brace, to append more members to."""
    return _json(fields)[:-1]


# The slimmed filter_data as JSON per slimming and stored text. It only
# changes with the catalog sync, so a rebuild after a change to copies takes
# it from here instead of reading and slimming 5 MB of JSON again. Replaced by
# each build, so it holds what the collection uses and nothing more.
_SlimKey = tuple[Callable[[Any], Any], str]
_slim_texts: dict[_SlimKey, str] = {}


def _slim_text(stored: str | None, slim, kept: dict[_SlimKey, str]) -> str:
    if stored is None:
        return "null"
    key = (slim, stored)
    text = _slim_texts.get(key)
    if text is None:
        text = _json(slim(json.loads(stored)))
    kept[key] = text
    return text


def build_collection_json(session: Session) -> str:
    """Cards with their owned printings and copies, by name, set and number,
    as JSON in the shape of list[CardCollectionRead]."""
    global _slim_texts
    # Two reads: the copies in order (small rows, quick to sort), then their
    # printings and cards with the large filter_data, each once. A printing
    # whose last copy goes in between is left out with that copy; the change
    # already makes the next request rebuild. Plain rows, without the ORM's
    # processing of them.
    connection = session.connection()
    copies = connection.execute(
        select(
            OwnedCopy.printing_id,
            OwnedCopy.id,
            OwnedCopy.location_id,
            OwnedCopy.condition,
            OwnedCopy.finish,
            OwnedCopy.language,
            OwnedCopy.purchase_price,
            OwnedCopy.purchase_date,
            OwnedCopy.notes,
            OwnedCopy.home_location_id,
            OwnedCopy.for_trade,
        )
        .join(Printing, Printing.id == OwnedCopy.printing_id)
        .join(Card, Card.id == Printing.card_id)
        .order_by(Card.name, Printing.set_code, Printing.collector_number, OwnedCopy.id)
    ).all()
    printing_rows = connection.execute(
        select(
            Printing.id,
            Printing.scryfall_id,
            Printing.set_code,
            Printing.collector_number,
            Printing.set_name,
            Printing.rarity,
            Printing.image_uri,
            Printing.eur_price,
            Printing.eur_foil_price,
            Printing.eur_etched_price,
            type_coerce(Printing.filter_data, Text).label("printing_filter_data"),
            Card.id,
            Card.oracle_id,
            Card.name,
            Card.mana_cost,
            Card.type_line,
            Card.oracle_text,
            type_coerce(Card.filter_data, Text).label("card_filter_data"),
        )
        .join(Card, Card.id == Printing.card_id)
        .where(col(Printing.id).in_(select(OwnedCopy.printing_id)))
    ).all()

    kept: dict[_SlimKey, str] = {}
    printings = {row[0]: row for row in printing_rows}
    copies_by_printing: dict[int, list[dict[str, Any]]] = {}
    printings_by_card: dict[int, list[int]] = {}
    for copy in copies:
        printing_id = copy[0]
        printing = printings.get(printing_id)
        if printing is None:
            continue
        listed = copies_by_printing.get(printing_id)
        if listed is None:
            listed = copies_by_printing[printing_id] = []
            printings_by_card.setdefault(printing[11], []).append(printing_id)
        listed.append(
            {
                "id": copy[1],
                "printing_id": printing_id,
                "location_id": copy[2],
                "condition": copy[3],
                "finish": copy[4],
                "language": copy[5],
                "purchase_price": copy[6],
                "purchase_date": copy[7],
                "notes": copy[8],
                "home_location_id": copy[9],
                "for_trade": copy[10],
            }
        )

    # Written piece by piece into one list and joined once: adding up the
    # strings card by card copied the whole answer several times over.
    parts = ["["]
    for card_id, printing_ids in printings_by_card.items():
        card = printings[printing_ids[0]]
        if len(parts) > 1:
            parts.append(",")
        parts += (
            _head(
                {
                    "id": card_id,
                    "oracle_id": card[12],
                    "name": card[13],
                    "mana_cost": card[14],
                    "type_line": card[15],
                    "oracle_text": card[16],
                }
            ),
            ',"filter_data":',
            _slim_text(card[17], slim_card_filter_data, kept),
            ',"printings":[',
        )
        for index, printing_id in enumerate(printing_ids):
            printing = printings[printing_id]
            parts += (
                "," if index else "",
                _head(
                    {
                        "id": printing_id,
                        "scryfall_id": printing[1],
                        "set_code": printing[2],
                        "collector_number": printing[3],
                        "set_name": printing[4],
                        "rarity": printing[5],
                        "image_uri": printing[6],
                        "eur_price": printing[7],
                        "eur_foil_price": printing[8],
                        "eur_etched_price": printing[9],
                    }
                ),
                ',"filter_data":',
                _slim_text(printing[10], slim_printing_filter_data, kept),
                ',"copies":',
                _json(copies_by_printing[printing_id]),
                "}",
            )
        parts.append("]}")
    parts.append("]")
    _slim_texts = kept
    return "".join(parts)


# The last answer per database (the tests use many), with the data version it
# was built at.
_answers: "WeakKeyDictionary[Engine, tuple[int, bytes]]" = WeakKeyDictionary()
_build_lock = threading.Lock()

# Tells this run of the backend from the last: after a restart, the data
# version counts from 0 again.
_RUN = secrets.token_hex(4)


def version_tag(version: int | None = None) -> str:
    """The data version as the frontend sees it, e.g. "3f9a1c2e-17"; the
    current one without an argument. A page that holds the collection of one
    tag reloads it only when the tag has changed (PERFORMANCE.md, P3)."""
    return f"{_RUN}-{data_version() if version is None else version}"


def collection_json(session: Session) -> tuple[str, bytes]:
    """The collection as JSON, from memory unless the database has changed,
    with the tag of the data version it was built at. The data may be newer
    than the tag (a write can finish while it is built), never older, so a
    page comparing tags reloads once too often at worst."""
    engine = session.get_bind()
    version = data_version()
    answer = _answers.get(engine)
    if answer is None or answer[0] != version:
        # One build at a time: requests arriving meanwhile take its result.
        with _build_lock:
            version = data_version()
            answer = _answers.get(engine)
            if answer is None or answer[0] != version:
                answer = (version, build_collection_json(session).encode("utf-8"))
                _answers[engine] = answer
    return version_tag(answer[0]), answer[1]
