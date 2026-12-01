"""Deck lists: what belongs in a deck, sorted into categories (AP 2.2).

A deck is a location of kind "deck" (locations.py). Its list names cards, owned
or not, by their Oracle identity, with a preferred printing and a quantity.
Categories work like Archidekt's: each entry may be in several, one of which
is its primary category; flags say whether a category counts towards the
deck's card count and price (Sideboard and Maybeboard do not).

Which copies physically sit in the deck is a separate question, answered by
the copies' location (moved with PUT /copies/bulk).

Changes to many entries at once go into the History: importing a list (AP 3.1)
and deleting a category (AP 3.2). Undoing one puts the whole list back as it
was. Editing single entries or categories is not logged.
"""

import re
from collections import Counter
from collections.abc import Iterable
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func
from sqlmodel import Session, col, select

import activity
import locations
from database import get_session
from models import (
    Card,
    DeckCategory,
    DeckEntry,
    DeckEntryCategory,
    Location,
    OwnedCopy,
    Printing,
)
from services.pricing import current_euro_price
from schemas import (
    CategoryBatch,
    CategoryOrder,
    DeckBuild,
    DeckFromList,
    DeckNeed,
    DeckTakeApart,
    DeckCategoryCreate,
    DeckCategoryRead,
    DeckCategoryUpdate,
    DeckEntryCreate,
    DeckEntryRead,
    DeckEntryUpdate,
    DeckImport,
    DeckImportResult,
    DeckRead,
    EntryCategory,
    ProxyCopies,
)

# The finish of printed proxies (as in services/pricing.py: worth nothing).
PROXY_FINISH = "Paper/Proxy"

# New categories of these names count neither towards the deck nor its price,
# as in Archidekt (and app/deck-list.ts, BOARDS).
BOARDS = {
    "sideboard",
    "maybeboard",
    "considering",
    "companion",
    "tokens",
    "attractions",
    "stickers",
}

router = APIRouter(prefix="/decks", tags=["decks"])


def get_deck(session: Session, deck_id: int) -> Location:
    deck = session.get(Location, deck_id)
    if deck is None or deck.kind != locations.DECK:
        raise HTTPException(status_code=404, detail="Deck not found.")
    return deck


def get_entry(session: Session, deck_id: int, entry_id: int) -> DeckEntry:
    entry = session.get(DeckEntry, entry_id)
    if entry is None or entry.deck_id != deck_id:
        raise HTTPException(status_code=404, detail="Deck entry not found.")
    return entry


def get_category(session: Session, deck_id: int, category_id: int) -> DeckCategory:
    category = session.get(DeckCategory, category_id)
    if category is None or category.deck_id != deck_id:
        raise HTTPException(status_code=404, detail="Category not found.")
    return category


def deck_categories(session: Session, deck_id: int) -> list[DeckCategory]:
    return list(
        session.exec(
            select(DeckCategory)
            .where(DeckCategory.deck_id == deck_id)
            .order_by(col(DeckCategory.position), col(DeckCategory.id))
        ).all()
    )


def list_rows(session: Session, deck_id: int) -> dict[str, list[Any]]:
    """The deck's list as rows ("categories", "entries", "links"): what the
    History keeps of a deleted deck or of a list before an import."""
    entries = list(
        session.exec(
            select(DeckEntry).where(DeckEntry.deck_id == deck_id).order_by(col(DeckEntry.id))
        ).all()
    )
    links = session.exec(
        select(DeckEntryCategory).where(
            col(DeckEntryCategory.entry_id).in_([entry.id for entry in entries])
        )
    ).all()
    return {
        "categories": deck_categories(session, deck_id),
        "entries": entries,
        "links": list(links),
    }


def delete_rows(session: Session, rows: dict[str, list[Any]]) -> None:
    """Deletes what list_rows() returned, links first."""
    for name in ("links", "entries", "categories"):
        for row in rows[name]:
            session.delete(row)
        session.flush()


def primary_categories(session: Session, entry_ids: list[int]) -> dict[int, int]:
    """Main category id per entry id; entries without categories are left out."""
    return {
        link.entry_id: link.category_id
        for link in session.exec(
            select(DeckEntryCategory).where(
                col(DeckEntryCategory.entry_id).in_(entry_ids),
                col(DeckEntryCategory.is_primary).is_(True),
            )
        ).all()
    }


ANY_CATEGORY = -1


def find_entry(
    session: Session,
    deck_id: int,
    card_id: int,
    printing_id: int | None,
    primary_id: int | None = ANY_CATEGORY,
    exclude_id: int | None = None,
) -> DeckEntry | None:
    """The deck's entry of this card in this printing (None: no printing) with
    this main category (None: uncategorized). An entry is one per card,
    printing and main category, so the same card can be in the deck and in
    the sideboard. ANY_CATEGORY: preferably the uncategorized one, else the
    first."""
    candidates = [
        entry
        for entry in session.exec(
            select(DeckEntry)
            .where(
                DeckEntry.deck_id == deck_id,
                DeckEntry.card_id == card_id,
                DeckEntry.printing_id == printing_id
                if printing_id is not None
                else col(DeckEntry.printing_id).is_(None),
            )
            .order_by(col(DeckEntry.id))
        ).all()
        if entry.id != exclude_id
    ]
    primaries = primary_categories(session, [entry.id for entry in candidates])
    same = [entry for entry in candidates if primaries.get(entry.id) == (
        None if primary_id == ANY_CATEGORY else primary_id
    )]
    if same:
        return same[0]
    return candidates[0] if candidates and primary_id == ANY_CATEGORY else None


def new_position(session: Session, deck_id: int, counts_in_deck: bool) -> int:
    """Where a new category goes: at the end, but one that counts goes before
    the categories at the end that do not (Sideboard, Maybeboard), so that
    those stay last; they move one down."""
    categories = deck_categories(session, deck_id)
    position = categories[-1].position + 1 if categories else 0
    if counts_in_deck:
        boards = []
        for category in reversed(categories):
            if category.counts_in_deck:
                break
            boards.append(category)
        if boards:
            position = boards[-1].position
            for category in boards:
                category.position += 1
                session.add(category)
            session.flush()
    return position


def resolve_card(
    session: Session, data: DeckEntryCreate
) -> tuple[Card, Printing | None]:
    """The card (and preferred printing) an entry request names: by printing
    (scryfall_id or printing_id), Oracle id or card id. Whatever is given must
    agree."""
    printing = None
    if data.scryfall_id is not None:
        printing = session.exec(
            select(Printing).where(Printing.scryfall_id == data.scryfall_id)
        ).first()
        if printing is None:
            raise HTTPException(status_code=404, detail="Printing not found.")
    if data.printing_id is not None:
        by_id = session.get(Printing, data.printing_id)
        if by_id is None:
            raise HTTPException(status_code=404, detail="Printing not found.")
        if printing is not None and by_id.id != printing.id:
            raise HTTPException(
                status_code=422, detail="scryfall_id and printing_id name different printings."
            )
        printing = by_id

    candidates = set()
    if printing is not None:
        candidates.add(printing.card_id)
    if data.card_id is not None:
        candidates.add(data.card_id)
    if data.oracle_id is not None:
        card = session.exec(select(Card).where(Card.oracle_id == data.oracle_id)).first()
        if card is None:
            raise HTTPException(status_code=404, detail="Card not found.")
        candidates.add(card.id)
    if not candidates:
        raise HTTPException(
            status_code=422,
            detail="Name the card by card_id, oracle_id, scryfall_id or printing_id.",
        )
    if len(candidates) > 1:
        raise HTTPException(
            status_code=422, detail="The card and the printing do not match."
        )
    card = session.get(Card, candidates.pop())
    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")
    return card, printing


def set_categories(
    session: Session, deck_id: int, entry: DeckEntry, categories: list[EntryCategory]
) -> None:
    """Replaces the entry's categories. With none marked primary, the first is."""
    category_ids = [item.category_id for item in categories]
    if len(set(category_ids)) != len(category_ids):
        raise HTTPException(status_code=422, detail="A category is listed twice.")
    if sum(item.is_primary for item in categories) > 1:
        raise HTTPException(
            status_code=422, detail="An entry has at most one primary category."
        )
    for category_id in category_ids:
        get_category(session, deck_id, category_id)

    for link in session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == entry.id)
    ).all():
        session.delete(link)
    session.flush()
    has_primary = any(item.is_primary for item in categories)
    for index, item in enumerate(categories):
        session.add(
            DeckEntryCategory(
                entry_id=entry.id,
                category_id=item.category_id,
                is_primary=item.is_primary or (not has_primary and index == 0),
            )
        )


def link_categories(session: Session, entry: DeckEntry, category_ids: list[int]) -> None:
    """Adds the categories the entry lacks; the first of them becomes its main
    category if it has none."""
    links = session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == entry.id)
    ).all()
    present = {link.category_id for link in links}
    has_primary = any(link.is_primary for link in links)
    for category_id in category_ids:
        if category_id not in present:
            session.add(
                DeckEntryCategory(
                    entry_id=entry.id, category_id=category_id, is_primary=not has_primary
                )
            )
            present.add(category_id)
            has_primary = True
    session.flush()


def merge_into(session: Session, entry: DeckEntry, other: DeckEntry) -> None:
    """Adds `other` to `entry`: its quantity, and its categories as further
    ones. `other` is deleted."""
    entry.quantity += other.quantity
    if entry.quantity > 999:
        raise HTTPException(status_code=422, detail="At most 999 of a card.")
    session.add(entry)
    links = session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == other.id)
    ).all()
    link_categories(
        session,
        entry,
        [link.category_id for link in sorted(links, key=lambda link: not link.is_primary)],
    )
    for link in links:
        session.delete(link)
    session.flush()
    session.delete(other)
    session.flush()


def merge_twins(session: Session, entry: DeckEntry) -> None:
    """Merges into `entry` the deck's other entries of its card, printing and
    main category, so that there is one."""
    primary = primary_categories(session, [entry.id]).get(entry.id)
    while twin := find_entry(
        session, entry.deck_id, entry.card_id, entry.printing_id, primary, exclude_id=entry.id
    ):
        merge_into(session, entry, twin)


# Archidekt's lists write categories as "[Removal,Draw{noDeck}]"; a name with
# these would come back as other categories.
SEPARATORS = set(",[]{}")
BAD_CATEGORY_NAME = "Category names cannot contain , [ ] { }."


def valid_category_name(name: str) -> str:
    """`name` trimmed, if it can be a category's name (else 422)."""
    name = name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Category name cannot be empty.")
    if len(name) > 80:
        raise HTTPException(status_code=422, detail="Category names have at most 80 characters.")
    if SEPARATORS & set(name):
        raise HTTPException(status_code=422, detail=BAD_CATEGORY_NAME)
    return name


def check_category_name(
    session: Session, deck_id: int, name: str, exclude_id: int | None = None
) -> str:
    name = valid_category_name(name)
    folded = name.casefold()
    for category in deck_categories(session, deck_id):
        if category.id != exclude_id and category.name.casefold() == folded:
            raise HTTPException(
                status_code=409, detail="The deck already has a category of that name."
            )
    return name


def read_entries(session: Session, deck_id: int) -> list[DeckEntryRead]:
    entries = session.exec(
        select(DeckEntry, Card, Printing)
        .join(Card, col(Card.id) == DeckEntry.card_id)
        .outerjoin(Printing, col(Printing.id) == DeckEntry.printing_id)
        .where(DeckEntry.deck_id == deck_id)
        .order_by(col(Card.name), col(DeckEntry.id))
    ).all()
    links: dict[int, list[EntryCategory]] = {}
    for link in session.exec(
        select(DeckEntryCategory).where(
            col(DeckEntryCategory.entry_id).in_([entry.id for entry, _, _ in entries])
        )
    ).all():
        links.setdefault(link.entry_id, []).append(
            EntryCategory(category_id=link.category_id, is_primary=link.is_primary)
        )
    # The cheapest printing of each card, for entries without a priced one.
    cheapest = dict(
        session.exec(
            select(Printing.card_id, func.min(Printing.eur_price))
            .where(
                col(Printing.card_id).in_({card.id for _, card, _ in entries}),
                col(Printing.eur_price).is_not(None),
            )
            .group_by(Printing.card_id)
        ).all()
    )

    def price(card: Card, printing: Printing | None) -> float | None:
        if printing is not None:
            for value in (printing.eur_price, printing.eur_foil_price, printing.eur_etched_price):
                if value is not None:
                    return float(value)
        value = cheapest.get(card.id)
        return float(value) if value is not None else None

    def mana_cost(card: Card) -> str | None:
        # Transforming cards have theirs on the faces; the front one counts.
        if card.mana_cost:
            return card.mana_cost
        faces = (card.filter_data or {}).get("card_faces") or []
        return (faces[0].get("mana_cost") or None) if faces else None

    return [
        DeckEntryRead(
            id=entry.id,
            card_id=card.id,
            oracle_id=card.oracle_id,
            card_name=card.name,
            mana_cost=mana_cost(card),
            type_line=card.type_line,
            printing_id=entry.printing_id,
            scryfall_id=printing.scryfall_id if printing else None,
            set_code=printing.set_code if printing else None,
            collector_number=printing.collector_number if printing else None,
            image_uri=printing.image_uri if printing else None,
            quantity=entry.quantity,
            categories=sorted(
                links.get(entry.id, []), key=lambda item: not item.is_primary
            ),
            cmc=(card.filter_data or {}).get("cmc"),
            color_identity=(card.filter_data or {}).get("color_identity") or [],
            produced_mana=(card.filter_data or {}).get("produced_mana") or [],
            legalities=(card.filter_data or {}).get("legalities") or {},
            oracle_text=card.oracle_text,
            price_eur=price(card, printing),
        )
        for entry, card, printing in entries
    ]


def read_entry(session: Session, deck_id: int, entry_id: int) -> DeckEntryRead:
    return next(entry for entry in read_entries(session, deck_id) if entry.id == entry_id)


# Before /{deck_id}, which would take "needs" for a deck id.
@router.get("/needs", response_model=list[DeckNeed])
def deck_needs(session: Session = Depends(get_session)):
    """What every deck's list asks for, per card: entries in categories that
    count towards the deck or its price, i.e. what building it gathers (not a
    Maybeboard). To tell whether taking a copy out of a deck leaves it short."""
    rows = session.exec(
        select(DeckEntry.id, DeckEntry.deck_id, DeckEntry.card_id, DeckEntry.quantity)
    ).all()
    mains = primary_categories(session, [row[0] for row in rows])
    categories = {category.id: category for category in session.exec(select(DeckCategory)).all()}
    needs: dict[tuple[int, int], int] = {}
    for entry_id, deck_id, card_id, quantity in rows:
        category = categories.get(mains.get(entry_id, -1))
        if category is not None and not (category.counts_in_deck or category.counts_in_price):
            continue
        needs[(deck_id, card_id)] = needs.get((deck_id, card_id), 0) + quantity
    cards = {
        card.id: card
        for card in session.exec(
            select(Card).where(col(Card.id).in_({card_id for _, card_id in needs}))
        ).all()
    }
    return [
        DeckNeed(
            deck_id=deck_id,
            card_id=card_id,
            quantity=quantity,
            card_name=cards[card_id].name,
            # The Basic supertype, snow and Wastes included (app/deck-view.ts).
            basic=re.search(r"\bBasic\b", cards[card_id].type_line or "") is not None,
        )
        for (deck_id, card_id), quantity in sorted(needs.items())
    ]


@router.get("/{deck_id}", response_model=DeckRead)
def read_deck(deck_id: int, session: Session = Depends(get_session)):
    deck = get_deck(session, deck_id)
    return DeckRead(
        id=deck_id,
        name=deck.name,
        color=deck.color,
        format=deck.format,
        notes=deck.notes,
        categories=[
            DeckCategoryRead.model_validate(category)
            for category in deck_categories(session, deck_id)
        ],
        entries=read_entries(session, deck_id),
        copy_ids=list(
            session.exec(
                select(OwnedCopy.id)
                .where(OwnedCopy.location_id == deck_id)
                .order_by(col(OwnedCopy.id))
            ).all()
        ),
    )


@router.post("/{deck_id}/entries", response_model=DeckEntryRead, status_code=201)
def add_entry(
    deck_id: int, data: DeckEntryCreate, session: Session = Depends(get_session)
):
    """Adds a card to the list. If the list has the card in the same printing
    and main category, that entry's quantity rises instead (and it gets the
    categories it lacks). Without categories, the card joins an entry of its
    printing, an uncategorized one if there is one; with an empty list of
    categories, an uncategorized one."""
    get_deck(session, deck_id)
    card, printing = resolve_card(session, data)
    printing_id = printing.id if printing else None
    if data.categories is None:
        entry = find_entry(session, deck_id, card.id, printing_id)
    else:
        marked = [item for item in data.categories if item.is_primary] or data.categories
        primary = marked[0].category_id if marked else None
        entry = find_entry(session, deck_id, card.id, printing_id, primary)
    created = entry is None
    if entry is None:
        entry = DeckEntry(
            deck_id=deck_id, card_id=card.id, printing_id=printing_id, quantity=0
        )
    entry.quantity += data.quantity
    if entry.quantity > 999:
        raise HTTPException(status_code=422, detail="At most 999 of a card.")
    session.add(entry)
    session.flush()
    if data.categories is not None:
        if created:
            set_categories(session, deck_id, entry, data.categories)
        else:
            for item in data.categories:
                get_category(session, deck_id, item.category_id)
            link_categories(session, entry, [item.category_id for item in data.categories])
    session.commit()
    return read_entry(session, deck_id, entry.id)


@router.put("/{deck_id}/entries/{entry_id}", response_model=DeckEntryRead)
def update_entry(
    deck_id: int,
    entry_id: int,
    data: DeckEntryUpdate,
    session: Session = Depends(get_session),
):
    """Changes quantity, printing or categories. Should the deck list the card
    in the new printing and main category already, that entry merges into
    this one."""
    get_deck(session, deck_id)
    entry = get_entry(session, deck_id, entry_id)
    sent = data.model_fields_set
    if "quantity" in sent and data.quantity is not None:
        entry.quantity = data.quantity
    if "printing_id" in sent:
        if data.printing_id is not None:
            printing = session.get(Printing, data.printing_id)
            if printing is None or printing.card_id != entry.card_id:
                raise HTTPException(
                    status_code=422, detail="That printing is not of this card."
                )
        entry.printing_id = data.printing_id
    session.add(entry)
    if "categories" in sent and data.categories is not None:
        set_categories(session, deck_id, entry, data.categories)
    session.flush()
    if sent & {"printing_id", "categories"}:
        merge_twins(session, entry)
    session.commit()
    return read_entry(session, deck_id, entry_id)


@router.delete("/{deck_id}/entries/{entry_id}", status_code=204)
def delete_entry(deck_id: int, entry_id: int, session: Session = Depends(get_session)):
    get_deck(session, deck_id)
    entry = get_entry(session, deck_id, entry_id)
    for link in session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == entry_id)
    ).all():
        session.delete(link)
    session.flush()
    session.delete(entry)
    session.commit()
    return Response(status_code=204)


def follow_copies(
    session: Session, changed: Iterable[tuple[OwnedCopy, dict[str, Any] | None]]
) -> list[dict[str, Any]]:
    """The deck list takes the versions of the copies put into a deck (AP 7.4).

    `changed` pairs each copy with the previous values of its changed fields
    (None: just created). Copies that came into a deck, or changed printing in
    one, count; for each of their cards, every entry of the card in that deck
    gets the printing of the copies it holds (see _follow). Call after the
    change, before activity.record; returns the entries' changes for its
    `entry_printings`."""
    moved = [
        copy
        for copy, before in changed
        if copy.location_id is not None
        and (before is None or "location_id" in before or "printing_id" in before)
    ]
    if not moved:
        return []
    deck_ids = set(
        session.exec(
            select(Location.id).where(
                col(Location.id).in_({copy.location_id for copy in moved}),
                Location.kind == locations.DECK,
            )
        ).all()
    )
    moved = [copy for copy in moved if copy.location_id in deck_ids]
    if not moved:
        return []
    session.flush()
    card_of = dict(
        session.exec(
            select(Printing.id, Printing.card_id).where(
                col(Printing.id).in_({copy.printing_id for copy in moved})
            )
        ).all()
    )
    changes: list[dict[str, Any]] = []
    for deck_id, card_id in sorted({(copy.location_id, card_of[copy.printing_id]) for copy in moved}):
        changes += _follow(session, deck_id, card_id)
    return changes


def _follow(session: Session, deck_id: int, card_id: int) -> list[dict[str, Any]]:
    """Spreads the deck's copies of a card over its entries as the deck view
    does (app/deck-view.ts): real copies before proxies, the main deck before
    the sideboard before the maybeboard; an entry keeps copies of its own
    printing first. Each entry then takes the printing most of its real
    copies have, or of its proxies if it holds no real one; on a tie its own,
    if among them. A printing that would make it a twin of another entry (same
    printing and main category) is skipped: the list keeps one entry each."""
    entries = list(
        session.exec(
            select(DeckEntry)
            .where(DeckEntry.deck_id == deck_id, DeckEntry.card_id == card_id)
            .order_by(col(DeckEntry.id))
        ).all()
    )
    if not entries:
        return []
    copies = list(
        session.exec(
            select(OwnedCopy)
            .join(Printing, col(Printing.id) == OwnedCopy.printing_id)
            .where(OwnedCopy.location_id == deck_id, Printing.card_id == card_id)
            .order_by(col(OwnedCopy.id))
        ).all()
    )
    mains = primary_categories(session, [entry.id for entry in entries])
    categories = {category.id: category for category in deck_categories(session, deck_id)}

    def level(entry: DeckEntry) -> int:
        category = categories.get(mains.get(entry.id, -1))
        if category is None or category.counts_in_deck:
            return 0
        return 1 if category.counts_in_price else 2

    pools = {
        "real": [copy for copy in copies if copy.finish != PROXY_FINISH],
        "proxies": [copy for copy in copies if copy.finish == PROXY_FINISH],
    }
    held: dict[int, dict[str, list[OwnedCopy]]] = {
        entry.id: {"real": [], "proxies": []} for entry in entries
    }
    for wanted_level in (0, 1, 2):
        group = [entry for entry in entries if level(entry) == wanted_level]
        for kind, pool in pools.items():
            for own_first in (True, False):
                for entry in group:
                    room = entry.quantity - sum(len(copies) for copies in held[entry.id].values())
                    if room <= 0:
                        continue
                    taken = [
                        copy
                        for copy in pool
                        if not own_first or copy.printing_id == entry.printing_id
                    ][:room]
                    held[entry.id][kind] += taken
                    for copy in taken:
                        pool.remove(copy)

    changes = []
    for entry in entries:
        chosen = held[entry.id]["real"] or held[entry.id]["proxies"]
        if not chosen:
            continue
        # Most copies first; on a tie its own printing, then the earliest copy.
        counts = Counter(copy.printing_id for copy in chosen)
        order = list(counts)
        candidates = sorted(
            counts,
            key=lambda printing_id: (
                -counts[printing_id],
                printing_id != entry.printing_id,
                order.index(printing_id),
            ),
        )
        twins = {
            other.printing_id
            for other in entries
            if other.id != entry.id and mains.get(other.id) == mains.get(entry.id)
        }
        printing_id = next(
            (candidate for candidate in candidates if candidate not in twins),
            entry.printing_id,
        )
        if printing_id != entry.printing_id:
            changes.append(
                {"id": entry.id, "deck_id": deck_id, "before": entry.printing_id, "after": printing_id}
            )
            entry.printing_id = printing_id
            session.add(entry)
    session.flush()
    return changes


def versions_text(changes: list[dict[str, Any]]) -> str:
    """"; the deck list shows the version of 2 entries now", for summaries."""
    if not changes:
        return ""
    count = len(changes)
    return f"; the deck list shows the version of {'1 entry' if count == 1 else f'{count:,} entries'} now"


def cards_text(count: int) -> str:
    return "1 card" if count == 1 else f"{count:,} cards"


def copies_text(count: int) -> str:
    return "1 copy" if count == 1 else f"{count:,} copies"


@router.post("/{deck_id}/build")
def build_deck(deck_id: int, data: DeckBuild, session: Session = Depends(get_session)):
    """Puts gathered copies into the deck (AP 4.1): from storage they
    remember it as home, from another deck they keep theirs. Copies in
    `swap_out` leave the deck for them and go home. One History entry; undo
    puts every copy back where it was."""
    deck = get_deck(session, deck_id)
    copy_ids = list(dict.fromkeys(data.copy_ids))
    swap_out = list(dict.fromkeys(data.swap_out))
    if not copy_ids and not swap_out:
        raise HTTPException(status_code=422, detail="Nothing to gather.")
    if set(copy_ids) & set(swap_out):
        raise HTTPException(status_code=422, detail="A copy cannot both come and go.")
    wanted = session.exec(select(OwnedCopy).where(col(OwnedCopy.id).in_(copy_ids + swap_out))).all()
    if len(wanted) != len(copy_ids) + len(swap_out):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")
    by_id = {copy.id: copy for copy in wanted}
    sources = {
        location.id: location
        for location in session.exec(
            select(Location).where(
                col(Location.id).in_({copy.location_id for copy in wanted} - {None})
            )
        ).all()
    }
    for copy_id in copy_ids:
        source = sources.get(by_id[copy_id].location_id)
        if source is not None and source.kind == locations.LENT:
            raise HTTPException(
                status_code=422, detail="Lent copies cannot be gathered; get them back first."
            )
    if any(by_id[copy_id].location_id != deck_id for copy_id in swap_out):
        raise HTTPException(status_code=422, detail="Only copies in the deck can leave it.")

    changes = []
    from_decks: dict[str, int] = {}
    for copy_id in copy_ids:
        copy = by_id[copy_id]
        if copy.location_id == deck_id:
            continue
        source = sources.get(copy.location_id)
        if source is not None and source.kind == locations.DECK:
            from_decks[source.name] = from_decks.get(source.name, 0) + 1
        changes.append(
            (copy, activity.apply_changes(copy, locations.placement(session, copy, deck_id)))
        )
        session.add(copy)
    gathered = len(changes)
    for copy_id in swap_out:
        copy = by_id[copy_id]
        home = locations.way_home(session, copy)
        changes.append(
            (copy, activity.apply_changes(copy, locations.placement(session, copy, home)))
        )
        session.add(copy)

    if not changes:
        session.rollback()
        return {"message": f"Nothing to change in {deck.name}."}
    summary = f"Built {deck.name}: {copies_text(gathered)} gathered"
    if from_decks:
        summary += " (" + ", ".join(
            f"{count:,} from {name}" for name, count in sorted(from_decks.items())
        ) + ")"
    if swap_out:
        summary += f"; {copies_text(len(swap_out))} it replaces went back"
    versions = follow_copies(session, changes)
    summary += versions_text(versions)
    activity.record(session, "deck_build", summary, updated=changes, entry_printings=versions)
    session.commit()
    return {"message": summary}


@router.post("/{deck_id}/proxies")
def add_proxies(deck_id: int, data: ProxyCopies, session: Session = Depends(get_session)):
    """Puts printed proxies into the deck (AP 5.2): new copies with the
    finish "Paper/Proxy", worth nothing, without a storage location to go
    back to. One History entry; undo deletes them."""
    deck = get_deck(session, deck_id)
    printing_ids = {item.printing_id for item in data.items}
    known = set(session.exec(select(Printing.id).where(col(Printing.id).in_(printing_ids))).all())
    if known != printing_ids:
        raise HTTPException(status_code=404, detail="One or more printings were not found.")
    created = [
        OwnedCopy(
            printing_id=item.printing_id,
            location_id=deck.id,
            condition="Near Mint",
            finish=PROXY_FINISH,
            language="English",
            purchase_price=Decimal("0"),
        )
        for item in data.items
        for _ in range(item.quantity)
    ]
    session.add_all(created)
    session.flush()
    versions = follow_copies(session, [(copy, None) for copy in created])
    summary = activity.summarize(
        session,
        [copy.printing_id for copy in created],
        "Put",
        f" into {deck.name} as {'a proxy' if len(created) == 1 else 'proxies'}",
    ) + versions_text(versions)
    activity.record(session, "add", summary, created=created, entry_printings=versions)
    session.commit()
    return {"message": summary}


@router.post("/{deck_id}/take-apart")
def take_apart(deck_id: int, data: DeckTakeApart, session: Session = Depends(get_session)):
    """Puts copies from the deck back (AP 4.2): each into the storage location
    given, usually its home, or unassigned. The deck and its list stay. One
    History entry; undo puts them back into the deck, homes and all."""
    deck = get_deck(session, deck_id)
    copy_ids = [item.copy_id for item in data.copies]
    if len(set(copy_ids)) != len(copy_ids):
        raise HTTPException(status_code=422, detail="A copy is listed twice.")
    copies = {
        copy.id: copy
        for copy in session.exec(select(OwnedCopy).where(col(OwnedCopy.id).in_(copy_ids))).all()
    }
    if len(copies) != len(copy_ids):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")
    if any(copy.location_id != deck_id for copy in copies.values()):
        raise HTTPException(status_code=422, detail="Only copies in the deck can be put back.")
    target_ids = {item.location_id for item in data.copies} - {None}
    targets = {
        location.id: location
        for location in session.exec(select(Location).where(col(Location.id).in_(target_ids))).all()
    }
    if len(targets) != len(target_ids):
        raise HTTPException(status_code=404, detail="Location not found.")
    if any(location.kind != locations.STORAGE for location in targets.values()):
        raise HTTPException(
            status_code=422, detail="Copies go back into storage locations, or unassigned."
        )

    changes = []
    for item in data.copies:
        copy = copies[item.copy_id]
        changes.append(
            (copy, activity.apply_changes(copy, locations.placement(session, copy, item.location_id)))
        )
        session.add(copy)
    unassigned = sum(1 for item in data.copies if item.location_id is None)
    verb = f"Tidied up {deck.name}" if data.tidy else f"Took {deck.name} apart"
    summary = f"{verb}: {copies_text(len(changes))} put back"
    if unassigned:
        summary += f" ({unassigned:,} unassigned)"
    activity.record(session, "deck_take_apart", summary, updated=changes)
    session.commit()
    return {"message": summary}


@router.post("/{deck_id}/import", response_model=DeckImportResult)
def import_list(deck_id: int, data: DeckImport, session: Session = Depends(get_session)):
    """Adds a list to the deck's list, or replaces it (see apply_list).
    Logged, so that undo puts the list back as it was."""
    deck = get_deck(session, deck_id)
    imported, listed_before, snapshot = apply_list(session, deck_id, data)

    if data.replace and listed_before:
        summary = (
            f"Replaced the deck list of {deck.name} with {cards_text(imported)} "
            f"(it had {cards_text(listed_before)})"
        )
    elif listed_before:
        summary = f"Added {cards_text(imported)} to the deck list of {deck.name}"
    else:
        summary = f"Imported {cards_text(imported)} as the deck list of {deck.name}"
    activity.record(
        session,
        "deck_import",
        summary,
        deck_list={"deck_id": deck_id, "name": deck.name, "before": snapshot},
    )
    session.commit()
    return DeckImportResult(message=summary, deck=read_deck(deck_id, session))


def apply_list(
    session: Session, deck_id: int, data: DeckImport
) -> tuple[int, int, dict[str, list[Any]]]:
    """Adds a list to the deck's list, or replaces it, without committing.
    Lines of the same card, printing and main category merge, and join the
    deck's entry as target() says; categories are found by name, whatever the
    case, or created. Returns the cards imported, the cards listed before and
    the list before, as rows for the History entry."""
    # Everything is checked before anything changes.
    card_ids = {item.card_id for item in data.entries}
    known_cards = set(session.exec(select(Card.id).where(col(Card.id).in_(card_ids))).all())
    if known_cards != card_ids:
        raise HTTPException(status_code=404, detail="Card not found.")
    printing_ids = {item.printing_id for item in data.entries} - {None}
    printings = {
        printing.id: printing
        for printing in session.exec(
            select(Printing).where(col(Printing.id).in_(printing_ids))
        ).all()
    }
    for item in data.entries:
        if item.printing_id is not None and (
            item.printing_id not in printings
            or printings[item.printing_id].card_id != item.card_id
        ):
            raise HTTPException(status_code=422, detail="A printing is not of its card.")
        for name in item.categories:
            valid_category_name(name)

    before = list_rows(session, deck_id)
    snapshot = {name: [row.model_dump() for row in rows] for name, rows in before.items()}
    listed_before = sum(entry.quantity for entry in before["entries"])
    if data.replace:
        delete_rows(session, before)

    definitions = {item.name.strip().casefold(): item for item in data.categories}
    categories = {item.name.casefold(): item for item in deck_categories(session, deck_id)}

    def category(name: str) -> DeckCategory:
        key = name.strip().casefold()
        if key not in categories:
            definition = definitions.get(key)
            counts = (
                (definition.counts_in_deck, definition.counts_in_price)
                if definition
                else (key not in BOARDS, key not in BOARDS)
            )
            created = DeckCategory(
                deck_id=deck_id,
                name=name.strip(),
                position=new_position(session, deck_id, counts[0]),
                counts_in_deck=counts[0],
                counts_in_price=counts[1],
            )
            session.add(created)
            session.flush()
            categories[key] = created
        return categories[key]

    # Lines of the same card, printing and main category become one entry;
    # the same card in the deck and in the sideboard stays apart.
    merged: dict[tuple[int, int | None, str | None], tuple[int, list[str], bool]] = {}
    for item in data.entries:
        main = item.categories[0].strip().casefold() if item.categories else None
        key = (item.card_id, item.printing_id, main)
        quantity, names, any_printing = merged.get(key, (0, [], True))
        seen = {name.strip().casefold() for name in names}
        merged[key] = (
            quantity + item.quantity,
            names + [name for name in item.categories if name.strip().casefold() not in seen],
            any_printing and item.match_any_printing,
        )
    # Entries the list was added to (none when it replaces them).
    earlier = set() if data.replace else {entry.id for entry in before["entries"]}

    def target(
        card_id: int, printing_id: int | None, main_id: int | None, any_printing: bool
    ) -> DeckEntry | None:
        """The entry a line's copies join. With a main category, the card's
        entry in it; without, one that counts towards the deck (a line
        without category is the main deck's), its uncategorized one first,
        never the sideboard's. Entries this list put in a category take no
        line without one. The printing must match unless the list named
        none; the same printing comes first."""
        candidates = session.exec(
            select(DeckEntry)
            .where(DeckEntry.deck_id == deck_id, DeckEntry.card_id == card_id)
            .order_by(col(DeckEntry.id))
        ).all()
        mains = primary_categories(session, [entry.id for entry in candidates])
        counting = {item.id: item.counts_in_deck for item in categories.values()}

        def fits(entry: DeckEntry) -> bool:
            main = mains.get(entry.id)
            if main_id is not None or main is None:
                return main == main_id
            return entry.id in earlier and counting.get(main, True)

        fitting = [
            entry
            for entry in candidates
            if fits(entry) and (any_printing or entry.printing_id == printing_id)
        ]
        fitting.sort(
            key=lambda entry: (entry.printing_id != printing_id, mains.get(entry.id) is not None)
        )
        return fitting[0] if fitting else None
    # New categories in the order the list defines them (e.g. Commander
    # first), the rest as the entries use them.
    used = {name.strip().casefold() for _, names, _ in merged.values() for name in names}
    for definition in data.categories:
        if definition.name.strip().casefold() in used:
            category(definition.name)

    for (card_id, printing_id, _), (quantity, names, any_printing) in merged.items():
        # The first category of a line is its main one.
        category_ids = [category(name).id for name in names]
        entry = target(
            card_id, printing_id, category_ids[0] if category_ids else None, any_printing
        ) or DeckEntry(deck_id=deck_id, card_id=card_id, printing_id=printing_id, quantity=0)
        entry.quantity += quantity
        if entry.quantity > 999:
            raise HTTPException(status_code=422, detail="At most 999 of a card.")
        session.add(entry)
        session.flush()
        link_categories(session, entry, category_ids)

    imported = sum(item.quantity for item in data.entries)
    return imported, listed_before, snapshot


@router.post("/from-list", response_model=DeckImportResult, status_code=201)
def create_from_list(data: DeckFromList, session: Session = Depends(get_session)):
    """A new deck with a pasted list as its deck list and the copies bought
    for it inside (AP 7.2): a precon. The copies call `home_location_id` home
    for taking the deck apart. One History entry; undoing it deletes the
    copies and removes the deck with its list."""
    name = locations.normalize_location_name(session, data.name)
    if data.home_location_id is not None:
        home = session.get(Location, data.home_location_id)
        if home is None or home.kind != locations.STORAGE:
            raise HTTPException(
                status_code=422, detail="The copies' home must be a storage location."
            )
    printing_ids = {item.printing_id for item in data.copies}
    printings = {
        printing.id: printing
        for printing in session.exec(
            select(Printing).where(col(Printing.id).in_(printing_ids))
        ).all()
    }
    if set(printings) != printing_ids:
        raise HTTPException(status_code=404, detail="Printing not found.")

    deck = Location(name=name, kind=locations.DECK, format=(data.format or "").strip() or None)
    session.add(deck)
    session.flush()
    imported, _, _ = apply_list(
        session,
        deck.id,
        DeckImport(replace=False, categories=data.categories, entries=data.entries),
    )
    copies = [
        OwnedCopy(
            printing_id=item.printing_id,
            location_id=deck.id,
            home_location_id=data.home_location_id,
            condition=item.condition,
            finish=item.finish,
            language=item.language,
            purchase_price=item.purchase_price
            if item.purchase_price is not None
            else current_euro_price(printings[item.printing_id], item.finish),
            purchase_date=item.purchase_date,
        )
        for item in data.copies
        for _ in range(item.quantity)
    ]
    session.add_all(copies)
    session.flush()

    summary = f"Created the deck {deck.name} from a list of {cards_text(imported)}"
    if copies:
        summary += f", with {copies_text(len(copies))} in it"
    activity.record(session, "deck_from_list", summary, created=copies, created_location=deck)
    session.commit()
    return DeckImportResult(message=summary, deck=read_deck(deck.id, session))


@router.post("/{deck_id}/categories", response_model=DeckCategoryRead, status_code=201)
def add_category(
    deck_id: int, data: DeckCategoryCreate, session: Session = Depends(get_session)
):
    get_deck(session, deck_id)
    category = DeckCategory(
        deck_id=deck_id,
        name=check_category_name(session, deck_id, data.name),
        position=new_position(session, deck_id, data.counts_in_deck),
        counts_in_deck=data.counts_in_deck,
        counts_in_price=data.counts_in_price,
    )
    session.add(category)
    session.commit()
    session.refresh(category)
    return category


@router.post("/{deck_id}/categories/batch", response_model=list[DeckCategoryRead])
def add_categories(
    deck_id: int, data: CategoryBatch, session: Session = Depends(get_session)
):
    """Adds the categories the deck lacks, in the given order after its own
    (counting ones before the boards at the end, see new_position): a
    template such as Commander's. Returns all of the deck's categories."""
    get_deck(session, deck_id)
    names = [valid_category_name(item.name) for item in data.categories]
    taken = {category.name.casefold() for category in deck_categories(session, deck_id)}
    for item, name in zip(data.categories, names):
        if name.casefold() in taken:
            continue
        taken.add(name.casefold())
        session.add(
            DeckCategory(
                deck_id=deck_id,
                name=name,
                position=new_position(session, deck_id, item.counts_in_deck),
                counts_in_deck=item.counts_in_deck,
                counts_in_price=item.counts_in_price,
            )
        )
        session.flush()
    session.commit()
    return deck_categories(session, deck_id)


@router.put("/{deck_id}/categories/order", response_model=list[DeckCategoryRead])
def order_categories(
    deck_id: int, data: CategoryOrder, session: Session = Depends(get_session)
):
    """Sets the order of all the deck's categories."""
    get_deck(session, deck_id)
    categories = {category.id: category for category in deck_categories(session, deck_id)}
    if sorted(data.category_ids) != sorted(categories):
        raise HTTPException(
            status_code=422, detail="List every category of the deck exactly once."
        )
    for position, category_id in enumerate(data.category_ids):
        categories[category_id].position = position
        session.add(categories[category_id])
    session.commit()
    return deck_categories(session, deck_id)


@router.put("/{deck_id}/categories/{category_id}", response_model=DeckCategoryRead)
def update_category(
    deck_id: int,
    category_id: int,
    data: DeckCategoryUpdate,
    session: Session = Depends(get_session),
):
    get_deck(session, deck_id)
    category = get_category(session, deck_id, category_id)
    if data.name is not None:
        category.name = check_category_name(session, deck_id, data.name, category_id)
    if data.counts_in_deck is not None:
        category.counts_in_deck = data.counts_in_deck
    if data.counts_in_price is not None:
        category.counts_in_price = data.counts_in_price
    session.add(category)
    session.commit()
    session.refresh(category)
    return category


@router.delete("/{deck_id}/categories/{category_id}", status_code=204)
def delete_category(
    deck_id: int, category_id: int, session: Session = Depends(get_session)
):
    """Deletes a category; its entries stay. Where it was an entry's primary
    category, the entry's next category (in deck order) becomes primary; an
    entry that now duplicates another (same card, printing and main category)
    merges into it. Logged, as it changes many entries at once: undo puts the
    list back as it was."""
    deck = get_deck(session, deck_id)
    category = get_category(session, deck_id, category_id)
    snapshot = {
        name: [row.model_dump() for row in rows]
        for name, rows in list_rows(session, deck_id).items()
    }
    positions = {item.id: item.position for item in deck_categories(session, deck_id)}
    links = session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.category_id == category_id)
    ).all()
    entry_ids = [link.entry_id for link in links]
    for link in links:
        if link.is_primary:
            others = session.exec(
                select(DeckEntryCategory).where(
                    DeckEntryCategory.entry_id == link.entry_id,
                    DeckEntryCategory.category_id != category_id,
                )
            ).all()
            if others:
                successor = min(others, key=lambda item: positions[item.category_id])
                successor.is_primary = True
                session.add(successor)
        session.delete(link)
    session.flush()
    session.delete(category)
    session.flush()
    for entry_id in entry_ids:
        # Merged into an earlier one already?
        entry = session.get(DeckEntry, entry_id)
        if entry is not None:
            merge_twins(session, entry)

    in_it = set(entry_ids)
    cards = sum(row["quantity"] for row in snapshot["entries"] if row["id"] in in_it)
    summary = f"Deleted the category {category.name} from {deck.name}"
    if cards:
        summary += f" ({cards_text(cards)} in it)"
    activity.record(
        session,
        "category_delete",
        summary,
        deck_list={"deck_id": deck_id, "name": deck.name, "before": snapshot},
    )
    session.commit()
    return Response(status_code=204)
