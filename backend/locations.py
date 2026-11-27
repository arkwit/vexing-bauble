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
for adding, editing, bulk moves and deletions alike.
"""

from typing import Any

from sqlmodel import Session

from models import Location, OwnedCopy

STORAGE = "storage"
DECK = "deck"
LENT = "lent"
KINDS = (STORAGE, DECK, LENT)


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


def with_placement(
    session: Session, copy: OwnedCopy, values: dict[str, Any]
) -> dict[str, Any]:
    """`values` for apply_changes(), with the home location set to match a
    changed location_id."""
    if "location_id" not in values:
        return values
    return {**values, **placement(session, copy, values["location_id"])}
