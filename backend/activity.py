"""Activity log: every change to copies and locations, and how to undo it.

Each change is recorded in the same transaction as the change itself, with
what undoing it needs:

  created   ids of the copies it created           undo deletes them
  created_in  the locations they were created in   (checked, see below)
  deleted   full rows of the copies it deleted     undo inserts them again
  updated   id, before and after of changed copies undo restores "before"
  location  full row of the location it deleted    undo recreates it
  deck      a deleted deck's list: entries,        undo recreates them
            categories and their links
  converted a storage location turned into a deck:  undo turns it back and
            its id, name and previous kind fields   drops its deck list
  deck_list a deck's list before an import:         undo puts it back,
            deck id, name and the rows              later edits included
  entry_printings  deck entries whose printing      undo restores "before"
            followed copies put into the deck:      where an entry still has
            id, deck id, before, after (AP 7.4)     "after"

Undo goes back one step at a time: an action can be undone only while no
later action that is still in effect touched the same copies or locations.
Ids are never reused (migration 2), so deleted rows come back under their id.
"""

from collections.abc import Iterable, Sequence
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlmodel import Session, col, select

import locations
from models import (
    ActivityLog,
    Card,
    DeckCategory,
    DeckEntry,
    DeckEntryCategory,
    Location,
    OwnedCopy,
    Printing,
)

COPY_FIELDS = (
    "printing_id",
    "location_id",
    "condition",
    "finish",
    "language",
    "purchase_price",
    "purchase_date",
    "notes",
    "home_location_id",
    "for_trade",
)

LOCATION_FIELDS = (
    "id",
    "name",
    "color",
    "cover_printing_id",
    "kind",
    "storage_type",
    "format",
    "notes",
    "borrower",
    "lent_at",
)

DATE_FIELDS = ("purchase_date", "lent_at")

FIELD_LABELS = {
    "location_id": "location",
    "home_location_id": "home location",
    "condition": "condition",
    "finish": "finish",
    "language": "language",
    "purchase_price": "purchase price",
    "purchase_date": "purchase date",
    "notes": "notes",
    "printing_id": "printing",
    "for_trade": "trade mark",
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def to_json(field: str, value: Any) -> Any:
    if value is None:
        return None
    if field == "purchase_price":
        return format(Decimal(str(value)).normalize(), "f")
    if field in DATE_FIELDS:
        return value.isoformat() if isinstance(value, date) else str(value)
    return value


def from_json(field: str, value: Any) -> Any:
    if value is None:
        return None
    if field == "purchase_price":
        return Decimal(value)
    if field in DATE_FIELDS:
        return date.fromisoformat(value)
    return value


def copy_row(copy: OwnedCopy) -> dict[str, Any]:
    return {"id": copy.id} | {
        field: to_json(field, getattr(copy, field)) for field in COPY_FIELDS
    }


def apply_changes(copy: OwnedCopy, values: dict[str, Any]) -> dict[str, Any]:
    """Sets `values` on `copy` and returns the previous values of the fields
    that actually changed, for record(updated=...)."""
    before = {}
    for field, value in values.items():
        if getattr(copy, field) != value:
            before[field] = getattr(copy, field)
            setattr(copy, field, value)
    return before


# --- Summaries ----------------------------------------------------------------


def summarize(
    session: Session, printing_ids: Sequence[int], verb: str, suffix: str = ""
) -> str:
    """E.g. "Moved Lightning Bolt (LEA #161) to Box" for one copy, or "Moved 3
    copies to Box: Counterspell · Lightning Bolt · Sol Ring" (at most three
    names) for more; `verb` and `suffix` go around the copies."""
    rows = {
        printing_id: (name, set_code, number)
        for name, printing_id, set_code, number in session.exec(
            select(Card.name, Printing.id, Printing.set_code, Printing.collector_number)
            .join(Printing, col(Printing.card_id) == Card.id)
            .where(col(Printing.id).in_(set(printing_ids)))
        ).all()
    }
    if len(printing_ids) == 1:
        name, set_code, number = rows.get(printing_ids[0], ("a card", "?", "?"))
        return f"{verb} {name} ({set_code.upper()} #{number}){suffix}"

    names = sorted({rows[i][0] for i in printing_ids if i in rows})
    # Not ", ": names like "Abdel Adrian, Gorion's Ward" contain commas.
    shown = " · ".join(names[:3])
    if len(names) > 3:
        shown += f" · +{len(names) - 3} more"
    return f"{verb} {len(printing_ids):,} copies{suffix}: {shown}"


def describe_fields(fields: Iterable[str]) -> str:
    """"location, condition and finish"."""
    labels = [FIELD_LABELS.get(field, field) for field in fields]
    if len(labels) < 2:
        return "".join(labels)
    return ", ".join(labels[:-1]) + " and " + labels[-1]


# --- Recording ----------------------------------------------------------------


def record(
    session: Session,
    action: str,
    summary: str,
    *,
    created: Iterable[OwnedCopy] = (),
    deleted: Iterable[OwnedCopy] = (),
    updated: Iterable[tuple[OwnedCopy, dict[str, Any]]] = (),
    location: Location | None = None,
    deck: dict[str, list[Any]] | None = None,
    converted: Location | None = None,
    created_location: Location | None = None,
    deck_list: dict[str, Any] | None = None,
    entry_printings: Sequence[dict[str, Any]] = (),
) -> ActivityLog:
    """Adds a log entry to the session; it commits with the change itself.

    Call after the change was applied and flushed (created copies need ids),
    but before the deleted copies are deleted. `updated` pairs each copy with
    the previous values of its changed fields (see apply_changes). `deck`
    holds a deleted deck's "entries", "categories" and "links" rows;
    `deck_list` a deck's "deck_id", "name" and its list "before" a change,
    as such rows (JSON already)."""
    payload: dict[str, Any] = {}
    created = list(created)
    if created:
        payload["created"] = [copy.id for copy in created]
        created_in = {
            location_id
            for copy in created
            for location_id in (copy.location_id, copy.home_location_id)
            if location_id is not None
        }
        if created_in:
            payload["created_in"] = sorted(created_in)
    deleted_rows = [copy_row(copy) for copy in deleted]
    if deleted_rows:
        payload["deleted"] = deleted_rows
    changes = [
        {
            "id": copy.id,
            "before": {field: to_json(field, value) for field, value in before.items()},
            "after": {
                field: to_json(field, getattr(copy, field)) for field in before
            },
        }
        for copy, before in updated
        if before
    ]
    if changes:
        payload["updated"] = changes
    if location is not None:
        payload["location"] = {
            field: to_json(field, getattr(location, field))
            for field in LOCATION_FIELDS
        }
    if created_location is not None:
        payload["created_location"] = {
            "id": created_location.id,
            "name": created_location.name,
            "kind": created_location.kind,
        }
    if converted is not None:
        payload["converted"] = {
            "id": converted.id,
            "name": converted.name,
            "before": {"kind": "storage", "storage_type": converted.storage_type},
        }
    if deck and any(deck.values()):
        payload["deck"] = {
            name: [row.model_dump() for row in rows] for name, rows in deck.items()
        }
    if deck_list is not None:
        payload["deck_list"] = deck_list
    if entry_printings:
        payload["entry_printings"] = list(entry_printings)

    entry = ActivityLog(
        created_at=_now(), action=action, summary=summary, payload=payload
    )
    session.add(entry)
    return entry


# --- Undo -----------------------------------------------------------------------


def _copies(payload: dict[str, Any]) -> set[int]:
    """Ids of the copies an entry created, deleted or changed."""
    return (
        set(payload.get("created", []))
        | {row["id"] for row in payload.get("deleted", [])}
        | {change["id"] for change in payload.get("updated", [])}
    )


def _locations_used(payload: dict[str, Any]) -> set[int]:
    """Locations the entry's copies were or are in, or call home; undoing
    needs them to exist."""
    fields = ("location_id", "home_location_id")
    used = set(payload.get("created_in", []))
    used.update(row.get(field) for row in payload.get("deleted", []) for field in fields)
    for change in payload.get("updated", []):
        for values in (change["before"], change["after"]):
            used.update(values.get(field) for field in fields)
    used.update(_deck_lists(payload))
    used.discard(None)
    return used


def _deck_lists(payload: dict[str, Any]) -> set[int]:
    """Decks whose list the entry replaced or added to."""
    return {payload["deck_list"]["deck_id"]} if "deck_list" in payload else set()


def _locations_removed(payload: dict[str, Any]) -> set[int]:
    """Locations the entry deleted or changed the kind of; whatever used them
    later has to be undone first."""
    removed = set()
    if "location" in payload:
        removed.add(payload["location"]["id"])
    if "converted" in payload:
        removed.add(payload["converted"]["id"])
    if "created_location" in payload:
        removed.add(payload["created_location"]["id"])
    return removed


def _conflict(entry: dict[str, Any], other: dict[str, Any]) -> str | None:
    if _copies(entry) & _copies(other):
        return "it changed the same copies"
    if _deck_lists(entry) & _deck_lists(other):
        return "it changed the same deck list"
    if (_locations_used(entry) & _locations_removed(other)) or (
        _locations_removed(entry) & (_locations_used(other) | _locations_removed(other))
    ):
        return "it changed the same location"
    return None


def copy_count(payload: dict[str, Any]) -> int:
    return (
        len(payload.get("created", []))
        + len(payload.get("deleted", []))
        + len(payload.get("updated", []))
    )


def undo_effect(payload: dict[str, Any]) -> str:
    """What undoing does, e.g. "Deletes the 3 copies it created."."""

    def copies(count: int) -> str:
        return "1 copy" if count == 1 else f"{count:,} copies"

    parts = []
    if "converted" in payload:
        parts.append(
            f"turns {payload['converted']['name']} back into a storage location "
            "without a deck list"
        )
    if "deck_list" in payload:
        deck_list = payload["deck_list"]
        listed = sum(row["quantity"] for row in deck_list["before"].get("entries", []))
        parts.append(
            f"puts the deck list of {deck_list['name']} back as it was before "
            f"({'1 card' if listed == 1 else f'{listed:,} cards'}), dropping any later "
            "edits to it"
        )
    if "location" in payload:
        kind = {"deck": "deck", "lent": "loan"}.get(
            payload["location"].get("kind"), "location"
        )
        parts.append(f"recreates the {kind} {payload['location']['name']}")
        entries = len(payload.get("deck", {}).get("entries", []))
        if entries:
            parts[-1] += " with its list"
    if payload.get("deleted"):
        parts.append(f"restores {copies(len(payload['deleted']))}")
    if payload.get("updated"):
        count = len(payload["updated"])
        parts.append(f"puts {copies(count)} back as {'it was' if count == 1 else 'they were'}")
    if payload.get("created"):
        count = len(payload["created"])
        parts.append(
            "deletes the copy it created"
            if count == 1
            else f"deletes the {count:,} copies it created"
        )
    if payload.get("entry_printings"):
        count = len(payload["entry_printings"])
        parts.append(
            "puts back the version of "
            + ("1 deck list entry" if count == 1 else f"{count:,} deck list entries")
        )
    if "created_location" in payload:
        created = payload["created_location"]
        if created.get("kind") == locations.DECK:
            parts.append(f"removes the deck {created['name']} with its list")
        else:
            parts.append(f"removes {created['name']}")
    if not parts:
        return "Changes nothing."
    text = ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1]
    return text[0].upper() + text[1:] + "."


def _location_name_taken(session: Session, name: str) -> bool:
    folded = name.casefold()
    return any(
        location.name.casefold() == folded for location in session.exec(select(Location)).all()
    )


def blocked_by(
    session: Session, entry: ActivityLog, later: Sequence[ActivityLog]
) -> str | None:
    """Why `entry` cannot be undone now, or None. `later` holds the entries
    after it that are still in effect."""
    # The newest conflicting entry is the one to undo next.
    for other in sorted(later, key=lambda item: item.id or 0, reverse=True):
        reason = _conflict(entry.payload, other.payload)
        if reason:
            return f"Undo “{other.summary}” first; {reason}."
    location = entry.payload.get("location")
    if location and _location_name_taken(session, location["name"]):
        return (
            f"A location named {location['name']} exists again. Rename it, then undo."
        )
    if location and location.get("kind") == locations.LENT:
        # Recreating the loan would give the borrower two.
        other = locations.open_loan_to(session, location.get("borrower") or "")
        if other is not None:
            return (
                f"{other.borrower} has another open loan, {other.name}. "
                "Mark it as returned, then undo."
            )
    return None


def later_in_effect(session: Session, entry: ActivityLog) -> list[ActivityLog]:
    return list(
        session.exec(
            select(ActivityLog).where(
                col(ActivityLog.id) > entry.id, col(ActivityLog.undone_at).is_(None)
            )
        ).all()
    )


def _drop_deck_list(session: Session, deck_id: int) -> None:
    entry_ids = list(
        session.exec(select(DeckEntry.id).where(DeckEntry.deck_id == deck_id)).all()
    )
    for rows in (
        select(DeckEntryCategory).where(col(DeckEntryCategory.entry_id).in_(entry_ids)),
        select(DeckEntry).where(DeckEntry.deck_id == deck_id),
        select(DeckCategory).where(DeckCategory.deck_id == deck_id),
    ):
        for row in session.exec(rows).all():
            session.delete(row)
        session.flush()


def undo(session: Session, activity_id: int) -> ActivityLog:
    entry = session.get(ActivityLog, activity_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="Activity not found.")
    if entry.undone_at is not None:
        raise HTTPException(status_code=409, detail="This change was already undone.")
    reason = blocked_by(session, entry, later_in_effect(session, entry))
    if reason:
        raise HTTPException(status_code=409, detail=reason)

    def inconsistent(detail: str) -> HTTPException:
        # Only reachable if the database was changed outside the app.
        return HTTPException(status_code=409, detail=f"Cannot undo: {detail}")

    payload = entry.payload
    if "location" in payload:
        # Entries from before locations had kinds were all binders.
        row = {"kind": "storage", "storage_type": "binder", **payload["location"]}
        row = {field: from_json(field, value) for field, value in row.items()}
        if session.get(Location, row["id"]) is not None:
            raise inconsistent(f"location {row['id']} exists.")
        session.add(Location(**row))
        session.flush()
        deck = payload.get("deck", {})
        for model, name in (
            (DeckCategory, "categories"),
            (DeckEntry, "entries"),
            (DeckEntryCategory, "links"),
        ):
            session.add_all(model(**values) for values in deck.get(name, []))
        session.flush()

    for row in payload.get("deleted", []):
        if session.get(OwnedCopy, row["id"]) is not None:
            raise inconsistent(f"copy {row['id']} exists.")
        if session.get(Printing, row["printing_id"]) is None:
            raise inconsistent("a printing of these copies is gone.")
        # Rows logged before a field existed lack it.
        values = {field: from_json(field, row.get(field)) for field in COPY_FIELDS}
        values["for_trade"] = bool(values["for_trade"])
        for field in ("location_id", "home_location_id"):
            if values[field] is not None and session.get(Location, values[field]) is None:
                values[field] = None
        session.add(OwnedCopy(id=row["id"], **values))

    if "converted" in payload:
        converted = payload["converted"]
        location = session.get(Location, converted["id"])
        if location is None or location.kind != "deck":
            raise inconsistent(f"{converted['name']} is no longer a deck.")
        for field, value in converted["before"].items():
            setattr(location, field, value)
        location.format = None
        session.add(location)
        # The list goes, including entries added after the conversion.
        _drop_deck_list(session, location.id)

    if "deck_list" in payload:
        deck_list = payload["deck_list"]
        deck = session.get(Location, deck_list["deck_id"])
        if deck is None or deck.kind != "deck":
            raise inconsistent(f"{deck_list['name']} is no longer a deck.")
        _drop_deck_list(session, deck.id)
        for model, name in (
            (DeckCategory, "categories"),
            (DeckEntry, "entries"),
            (DeckEntryCategory, "links"),
        ):
            session.add_all(model(**values) for values in deck_list["before"].get(name, []))
            session.flush()

    for change in payload.get("updated", []):
        copy = session.get(OwnedCopy, change["id"])
        if copy is None:
            raise inconsistent(f"copy {change['id']} is gone.")
        for field, value in change["before"].items():
            setattr(copy, field, from_json(field, value))
        session.add(copy)

    for copy_id in payload.get("created", []):
        copy = session.get(OwnedCopy, copy_id)
        if copy is not None:
            session.delete(copy)

    # Versions changed since (by hand or by later copies) stay.
    for change in payload.get("entry_printings", []):
        deck_entry = session.get(DeckEntry, change["id"])
        if deck_entry is not None and deck_entry.printing_id == change["after"]:
            deck_entry.printing_id = change["before"]
            session.add(deck_entry)

    if "created_location" in payload:
        # Created for this action (a new loan or deck), and empty again now.
        session.flush()
        created = session.get(Location, payload["created_location"]["id"])
        still_used = session.exec(
            select(OwnedCopy.id).where(
                (OwnedCopy.location_id == created.id)
                | (OwnedCopy.home_location_id == created.id)
            )
        ).first() if created is not None else None
        if created is not None and still_used is None:
            if created.kind == locations.DECK:
                _drop_deck_list(session, created.id)
            session.delete(created)

    entry.undone_at = _now()
    session.add(entry)
    session.commit()
    session.refresh(entry)
    return entry


# --- Listing ----------------------------------------------------------------------


def utc_iso(value: datetime | None) -> str | None:
    """"2026-11-26T19:43:40Z"; naive values from the database are UTC."""
    if value is None:
        return None
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value.isoformat(timespec="seconds") + "Z"


def list_activity(session: Session, limit: int) -> list[dict[str, Any]]:
    """The newest entries first, each with whether and how it can be undone."""
    entries = session.exec(
        select(ActivityLog).order_by(col(ActivityLog.id).desc()).limit(limit)
    ).all()
    result = []
    for index, entry in enumerate(entries):
        # Every later entry is newer, so it is in this list.
        later = [other for other in entries[:index] if other.undone_at is None]
        result.append(
            {
                "id": entry.id,
                "created_at": utc_iso(entry.created_at),
                "action": entry.action,
                "summary": entry.summary,
                "copy_count": copy_count(entry.payload),
                "undone_at": utc_iso(entry.undone_at),
                "undo_effect": undo_effect(entry.payload),
                "blocked_by": None
                if entry.undone_at is not None
                else blocked_by(session, entry, later),
            }
        )
    return result
