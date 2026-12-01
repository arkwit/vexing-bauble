"""Finding cards by the names a deck list gives them (AP 3.1).

Lists name cards as players write them: "Delver of Secrets" for a double-faced
card, "Fire/Ice" for a split card, "Lim-Dul" without the accent. A name is
looked up by its full name first, then by its front face, both normalized as
the frontend does (app/deck-list.ts, normalizeCardName).

The catalog also holds tokens, emblems and art-series cards; those share names
with real cards ("Delver of Secrets // Delver of Secrets" is an art card), so
real cards win a tie.
"""

import re
import unicodedata

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlmodel import Session, col, select

from database import get_session
from models import Card, OwnedCopy, Printing, ScryfallCatalogState
from services.scryfall_catalog import get_catalog_status
from schemas import (
    CardMatch,
    CardNameQuery,
    CardResolveRequest,
    ResolvedCard,
    ResolvedPrinting,
)

router = APIRouter(prefix="/cards", tags=["cards"])


def normalize_name(name: str) -> str:
    text = unicodedata.normalize("NFKD", name)
    text = "".join(char for char in text if not unicodedata.combining(char))
    text = re.sub(r"[‘’`]", "'", text)
    text = re.sub(r"\s*/{1,3}\s*", " // ", text)
    return re.sub(r"\s+", " ", text).strip().casefold()


def _is_real_card(type_line: str | None) -> bool:
    """Not a token, emblem or art-series card ("Card // Card")."""
    types = (type_line or "").split(" — ")[0].split()
    return not ({"Token", "Emblem"} & set(types) or types[:1] == ["Card"])


class NameIndex:
    """Card ids by full and by front-face name, real cards first."""

    def __init__(self, rows: list[tuple[int, str, str | None]]):
        self.full: dict[str, list[int]] = {}
        self.front: dict[str, list[int]] = {}
        # Real cards first, then by id, so that ties are stable.
        for card_id, name, _ in sorted(rows, key=lambda row: (not _is_real_card(row[2]), row[0])):
            normalized = normalize_name(name)
            self.full.setdefault(normalized, []).append(card_id)
            front = normalized.split(" // ")[0]
            if front != normalized:
                self.front.setdefault(front, []).append(card_id)

    def find(self, name: str) -> int | None:
        normalized = normalize_name(name)
        matches = self.full.get(normalized) or self.front.get(normalized)
        return matches[0] if matches else None


_index_cache: tuple[tuple, NameIndex] | None = None


def name_index(session: Session) -> NameIndex:
    """Built once per database and catalog state: some 40,000 names take a
    moment. A catalog update can rename cards without changing their number,
    so the state's date is part of the key."""
    global _index_cache
    count, max_id = session.exec(select(func.count(Card.id), func.max(Card.id))).one()
    state = session.get(ScryfallCatalogState, 1)
    key = (
        str(session.get_bind().url),
        count,
        max_id,
        state.bulk_updated_at if state else None,
    )
    if _index_cache is None or _index_cache[0] != key:
        rows = session.exec(select(Card.id, Card.name, Card.type_line)).all()
        _index_cache = (key, NameIndex(list(rows)))
    return _index_cache[1]


def _printing_view(printing: Printing) -> ResolvedPrinting:
    return ResolvedPrinting(
        id=printing.id,
        scryfall_id=printing.scryfall_id,
        set_code=printing.set_code,
        collector_number=printing.collector_number,
        image_uri=printing.image_uri,
        small_image_uri=printing.small_image_uri,
        set_name=printing.set_name,
        finishes=[finish for finish in (printing.finish_options or "").split(",") if finish],
        eur_price=printing.eur_price,
        eur_foil_price=printing.eur_foil_price,
        eur_etched_price=printing.eur_etched_price,
    )


def _set_printings(
    session: Session, card_id: int, set_code: str, collector_number: str | None
) -> list[Printing]:
    """The card's printings in the set, only the one numbered so if given."""
    printings = session.exec(
        select(Printing).where(
            Printing.card_id == card_id,
            func.lower(Printing.set_code) == set_code.casefold(),
        )
    ).all()
    if collector_number is not None:
        wanted = collector_number.casefold()
        printings = [p for p in printings if p.collector_number.casefold() == wanted]
    return list(printings)


def _listed_printing(
    session: Session, card_id: int, set_code: str, collector_number: str | None
) -> Printing | None:
    printings = _set_printings(session, card_id, set_code, collector_number)
    # Without a number, the lowest one of the set.
    return min(
        printings,
        key=lambda p: (len(p.collector_number), p.collector_number),
        default=None,
    )


# Printings not to play with: gold-bordered, anniversary and oversized cards,
# tokens and the like, and online-only ones.
NOT_FOR_PLAY = {"memorabilia", "token", "minigame", "alchemy", "treasure_chest"}


def for_play(printing: Printing) -> bool:
    data = printing.filter_data or {}
    games = data.get("games")
    return not (
        data.get("oversized")
        or data.get("digital")
        or (isinstance(games, list) and "paper" not in games)
        or data.get("set_type") in NOT_FOR_PLAY
    )


def latest_printings(session: Session, cards: list[Card]) -> dict[int, Printing]:
    """Each card's latest printing to play with (paper, card-sized, not a
    collector's piece), else its latest one at all."""
    printings: dict[int, list[Printing]] = {}
    for printing in session.exec(
        select(Printing)
        .where(col(Printing.card_id).in_([card.id for card in cards]))
        .order_by(col(Printing.released_at).desc(), Printing.id)
    ).all():
        printings.setdefault(printing.card_id, []).append(printing)
    result = {}
    for card in cards:
        candidates = printings.get(card.id, [])
        latest = next((p for p in candidates if p.scryfall_id == card.latest_scryfall_id), None)
        if latest is not None and for_play(latest):
            result[card.id] = latest
            continue
        chosen = next(
            (p for p in candidates if for_play(p)),
            latest or (candidates[0] if candidates else None),
        )
        if chosen is not None:
            result[card.id] = chosen
    return result


def owned_printings(session: Session, card_ids: set[int]) -> dict[int, int]:
    """Per card, the printing you own most copies of (the lowest id on a
    tie); cards you own no copy of are left out."""
    owned: dict[int, int] = {}
    for card_id, printing_id, _ in session.exec(
        select(Printing.card_id, Printing.id, func.count(OwnedCopy.id))
        .join(OwnedCopy, col(OwnedCopy.printing_id) == Printing.id)
        .where(col(Printing.card_id).in_(card_ids))
        .group_by(Printing.card_id, Printing.id)
        .order_by(func.count(OwnedCopy.id).desc(), Printing.id)
    ).all():
        owned.setdefault(card_id, printing_id)
    return owned


def _strict_printing(session: Session, card_id: int, line: CardNameQuery):
    """(printing, missing, ambiguous) for a line, guessing nothing: the
    printing it names by set and number, or the set's only one of the card."""
    if not line.set_code:
        return None, False, False
    printings = _set_printings(session, card_id, line.set_code, line.collector_number)
    if len(printings) == 1:
        return printings[0], False, False
    return None, not printings, len(printings) > 1


def resolve(
    session: Session, lines: list[CardNameQuery], strict: bool = False
) -> list[CardMatch]:
    index = name_index(session)
    card_ids = {line_index: index.find(line.name) for line_index, line in enumerate(lines)}
    found = {i for i in card_ids.values() if i is not None}
    cards = {
        card.id: card
        for card in session.exec(select(Card).where(col(Card.id).in_(found))).all()
    }
    # For lines without a printing: the one you own most copies of.
    owned = {} if strict else owned_printings(session, found)
    latest = (
        {}
        if strict
        else latest_printings(session, [card for card in cards.values() if card.id not in owned])
    )

    results = []
    for line_index, line in enumerate(lines):
        card = cards.get(card_ids[line_index])
        if card is None:
            results.append(CardMatch())
            continue
        printing, source, missing, ambiguous = None, None, False, False
        if strict:
            printing, missing, ambiguous = _strict_printing(session, card.id, line)
            source = "listed" if printing else None
        elif line.set_code:
            printing = _listed_printing(session, card.id, line.set_code, line.collector_number)
            source, missing = ("listed", False) if printing else (None, True)
        if printing is None and card.id in owned:
            printing, source = session.get(Printing, owned[card.id]), "owned"
        if printing is None and card.id in latest:
            printing, source = latest[card.id], "latest"
        results.append(
            CardMatch(
                card=ResolvedCard(
                    id=card.id,
                    oracle_id=card.oracle_id,
                    name=card.name,
                    type_line=card.type_line,
                    mana_cost=card.mana_cost,
                ),
                printing=_printing_view(printing) if printing else None,
                printing_source=source,
                listed_printing_missing=missing,
                listed_printing_ambiguous=ambiguous,
            )
        )
    return results


@router.post("/resolve", response_model=list[CardMatch])
def resolve_cards(request: CardResolveRequest, session: Session = Depends(get_session)):
    """The card (and a printing) for each line of a list, in order."""
    # While the catalog downloads, cards not loaded yet would count as
    # unknown; a refresh of a ready catalog is fine.
    status = get_catalog_status()
    if status["status"] != "ready":
        detail = status.get("error") or status.get("message")
        raise HTTPException(
            status_code=503,
            detail=f"The local card catalog is not ready, so cards cannot be looked up yet. {detail}",
        )
    return resolve(session, request.lines, strict=request.strict)
