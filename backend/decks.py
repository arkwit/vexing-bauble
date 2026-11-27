"""Deck lists: what belongs in a deck, sorted into categories (AP 2.2).

A deck is a location of kind "deck" (locations.py). Its list names cards, owned
or not, by their Oracle identity, with a preferred printing and a quantity.
Categories work like Archidekt's: each entry may be in several, one of which
is its primary category; flags say whether a category counts towards the
deck's card count and price (Sideboard and Maybeboard do not).

Which copies physically sit in the deck is a separate question, answered by
the copies' location (moved with PUT /copies/bulk).
"""

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlmodel import Session, col, select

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
from schemas import (
    CategoryOrder,
    DeckCategoryCreate,
    DeckCategoryRead,
    DeckCategoryUpdate,
    DeckEntryCreate,
    DeckEntryRead,
    DeckEntryUpdate,
    DeckRead,
    EntryCategory,
)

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


def same_printing(entry: DeckEntry):
    """Where-clause for the deck's other entries of `entry`'s card and printing."""
    return (
        DeckEntry.deck_id == entry.deck_id,
        DeckEntry.card_id == entry.card_id,
        DeckEntry.id != entry.id,
        DeckEntry.printing_id == entry.printing_id
        if entry.printing_id is not None
        else col(DeckEntry.printing_id).is_(None),
    )


def merge_into(session: Session, entry: DeckEntry, other: DeckEntry) -> None:
    """Adds `other` to `entry`: its quantity, and its categories as further
    ones (primary only if `entry` has none). `other` is deleted."""
    entry.quantity += other.quantity
    if entry.quantity > 999:
        raise HTTPException(status_code=422, detail="At most 999 of a card.")
    session.add(entry)
    session.flush()
    links = session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == entry.id)
    ).all()
    has_primary = any(link.is_primary for link in links)
    present = {link.category_id for link in links}
    for link in session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.entry_id == other.id)
    ).all():
        if link.category_id not in present:
            session.add(
                DeckEntryCategory(
                    entry_id=entry.id,
                    category_id=link.category_id,
                    is_primary=link.is_primary and not has_primary,
                )
            )
        session.delete(link)
    session.flush()
    session.delete(other)


def check_category_name(
    session: Session, deck_id: int, name: str, exclude_id: int | None = None
) -> str:
    name = name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Category name cannot be empty.")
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
    return [
        DeckEntryRead(
            id=entry.id,
            card_id=card.id,
            oracle_id=card.oracle_id,
            card_name=card.name,
            mana_cost=card.mana_cost,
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
        )
        for entry, card, printing in entries
    ]


def read_entry(session: Session, deck_id: int, entry_id: int) -> DeckEntryRead:
    return next(entry for entry in read_entries(session, deck_id) if entry.id == entry_id)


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
    """Adds a card to the list. The same card in the same printing raises the
    quantity of the existing entry instead."""
    get_deck(session, deck_id)
    card, printing = resolve_card(session, data)
    printing_id = printing.id if printing else None
    entry = session.exec(
        select(DeckEntry).where(
            DeckEntry.deck_id == deck_id,
            DeckEntry.card_id == card.id,
            DeckEntry.printing_id == printing_id
            if printing_id is not None
            else col(DeckEntry.printing_id).is_(None),
        )
    ).first()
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
        set_categories(session, deck_id, entry, data.categories)
    session.commit()
    return read_entry(session, deck_id, entry.id)


@router.put("/{deck_id}/entries/{entry_id}", response_model=DeckEntryRead)
def update_entry(
    deck_id: int,
    entry_id: int,
    data: DeckEntryUpdate,
    session: Session = Depends(get_session),
):
    """Changes quantity, printing or categories. Should the deck list the new
    printing already, that entry merges into this one."""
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
    if "printing_id" in sent:
        for other in session.exec(select(DeckEntry).where(*same_printing(entry))).all():
            merge_into(session, entry, other)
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


@router.post("/{deck_id}/categories", response_model=DeckCategoryRead, status_code=201)
def add_category(
    deck_id: int, data: DeckCategoryCreate, session: Session = Depends(get_session)
):
    get_deck(session, deck_id)
    existing = deck_categories(session, deck_id)
    category = DeckCategory(
        deck_id=deck_id,
        name=check_category_name(session, deck_id, data.name),
        position=max((item.position for item in existing), default=-1) + 1,
        counts_in_deck=data.counts_in_deck,
        counts_in_price=data.counts_in_price,
    )
    session.add(category)
    session.commit()
    session.refresh(category)
    return category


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
    category, the entry's next category (in deck order) becomes primary."""
    get_deck(session, deck_id)
    category = get_category(session, deck_id, category_id)
    positions = {item.id: item.position for item in deck_categories(session, deck_id)}
    links = session.exec(
        select(DeckEntryCategory).where(DeckEntryCategory.category_id == category_id)
    ).all()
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
    session.commit()
    return Response(status_code=204)
