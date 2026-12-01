"""Where copies are: one location per copy, and the way home from a deck.

A copy is in at most one location: ownedcopy.location_id is a single column,
so it cannot be in two places at once. Storage locations (binders, boxes, …)
are where copies live. A copy taken into a deck, or lent to someone, remembers
the storage location it came from in home_location_id, so that taking the deck
apart (or getting the cards back) can put it back:

  copy is in storage or nowhere     home_location_id is NULL
  copy is in a deck or lent out     home_location_id is the storage location it
                                    came from, kept when it moves on to another
                                    deck or loan; NULL if it came from nowhere

Every change of a copy's location goes through placement(), so the rule holds
for adding, editing, bulk moves and deletions alike. Turning a storage location
into a deck re-homes the copies that called it home (main.convert_to_deck).

A person has at most one open loan, so lending them more cards has one place
to go; borrowers are compared whatever the case.
"""

from typing import Any

from fastapi import HTTPException
from sqlmodel import Session, col, select

from models import Location, OwnedCopy

STORAGE = "storage"
DECK = "deck"
LENT = "lent"
KINDS = (STORAGE, DECK, LENT)

DUPLICATE_LOCATION_NAME = "A location with that name already exists."


def normalize_location_name(
    session: Session, name: str, exclude_location_id: int | None = None
) -> str:
    normalized_name = name.strip()
    if not normalized_name:
        raise HTTPException(status_code=422, detail="Location name cannot be empty.")

    # Compared in Python: SQLite's lower() folds only ASCII letters, so
    # "Übersicht" and "übersicht" would not match in SQL.
    folded_name = normalized_name.casefold()
    for location in session.exec(select(Location)).all():
        if location.id != exclude_location_id and location.name.casefold() == folded_name:
            raise HTTPException(status_code=409, detail=DUPLICATE_LOCATION_NAME)

    return normalized_name


def placement(
    session: Session, copy: OwnedCopy, target_id: int | None
) -> dict[str, Any]:
    """The values that put `copy` into location `target_id` (None: nowhere)."""
    target = session.get(Location, target_id) if target_id is not None else None
    if target is None or target.kind == STORAGE:
        home = None
    else:
        current = (
            session.get(Location, copy.location_id)
            if copy.location_id is not None
            else None
        )
        home = (
            current.id
            if current is not None and current.kind == STORAGE
            else copy.home_location_id
        )
    return {"location_id": target_id, "home_location_id": home}


def way_home(session: Session, copy: OwnedCopy) -> int | None:
    """Where a copy leaving its deck or loan goes: its home, if that still is
    a storage location other than where it is; otherwise nowhere (None)."""
    if copy.home_location_id in (None, copy.location_id):
        return None
    home = session.get(Location, copy.home_location_id)
    return home.id if home is not None and home.kind == STORAGE else None


def open_loan_to(
    session: Session, borrower: str, exclude_location_id: int | None = None
) -> Location | None:
    """The open loan to `borrower`, if there is one."""
    # Compared in Python: SQLite's lower() folds only ASCII letters.
    folded = borrower.strip().casefold()
    return next(
        (
            location
            for location in session.exec(
                select(Location)
                .where(Location.kind == LENT)
                .order_by(col(Location.id))
            ).all()
            if location.id != exclude_location_id
            and (location.borrower or "").casefold() == folded
        ),
        None,
    )


def with_placement(
    session: Session, copy: OwnedCopy, values: dict[str, Any]
) -> dict[str, Any]:
    """`values` for apply_changes(), with the home location set to match a
    changed location_id."""
    if "location_id" not in values:
        return values
    return {**values, **placement(session, copy, values["location_id"])}
