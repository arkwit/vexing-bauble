"""Activity log: every change to copies and binders, and how to undo it.

Each change is recorded in the same transaction as the change itself, with
what undoing it needs:

  created  ids of the copies it created          undo deletes them
  deleted  full rows of the copies it deleted    undo inserts them again
  updated  id, before and after of changed copies undo restores "before"
  binder   full row of the binder it deleted      undo recreates it

Undo goes back one step at a time: an action can be undone only while no
later action that is still in effect touched the same copies or binders.
Ids are never reused (migration 2), so deleted rows come back under their id.
"""

from collections.abc import Iterable, Sequence
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlmodel import Session, col, select

from models import ActivityLog, Binder, Card, OwnedCopy, Printing

COPY_FIELDS = (
    "printing_id",
    "binder_id",
    "condition",
    "finish",
    "language",
    "purchase_price",
    "purchase_date",
    "notes",
)

FIELD_LABELS = {
    "binder_id": "binder",
    "condition": "condition",
    "finish": "finish",
    "language": "language",
    "purchase_price": "purchase price",
    "purchase_date": "purchase date",
    "notes": "notes",
    "printing_id": "printing",
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def to_json(field: str, value: Any) -> Any:
    if value is None:
        return None
    if field == "purchase_price":
        return format(Decimal(str(value)).normalize(), "f")
    if field == "purchase_date":
        return value.isoformat() if isinstance(value, date) else str(value)
    return value


def from_json(field: str, value: Any) -> Any:
    if value is None:
        return None
    if field == "purchase_price":
        return Decimal(value)
    if field == "purchase_date":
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
    """"binder, condition and finish"."""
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
    binder: Binder | None = None,
) -> ActivityLog:
    """Adds a log entry to the session; it commits with the change itself.

    Call after the change was applied and flushed (created copies need ids),
    but before the deleted copies are deleted. `updated` pairs each copy with
    the previous values of its changed fields (see apply_changes)."""
    payload: dict[str, Any] = {}
    created_ids = [copy.id for copy in created]
    if created_ids:
        payload["created"] = created_ids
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
    if binder is not None:
        payload["binder"] = {
            "id": binder.id,
            "name": binder.name,
            "color": binder.color,
            "cover_printing_id": binder.cover_printing_id,
        }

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


def _binders_used(payload: dict[str, Any]) -> set[int]:
    """Binders the entry's copies were or are in; undoing needs them to exist."""
    used = {row["binder_id"] for row in payload.get("deleted", [])}
    for change in payload.get("updated", []):
        used.add(change["before"].get("binder_id"))
        used.add(change["after"].get("binder_id"))
    used.discard(None)
    return used


def _binders_removed(payload: dict[str, Any]) -> set[int]:
    return {payload["binder"]["id"]} if "binder" in payload else set()


def _conflict(entry: dict[str, Any], other: dict[str, Any]) -> str | None:
    if _copies(entry) & _copies(other):
        return "it changed the same copies"
    if (_binders_used(entry) & _binders_removed(other)) or (
        _binders_removed(entry) & (_binders_used(other) | _binders_removed(other))
    ):
        return "it changed the same binder"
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
    if "binder" in payload:
        parts.append(f"recreates the binder {payload['binder']['name']}")
    if payload.get("deleted"):
        parts.append(f"restores {copies(len(payload['deleted']))}")
    if payload.get("updated"):
        parts.append(f"puts {copies(len(payload['updated']))} back as they were")
    if payload.get("created"):
        count = len(payload["created"])
        parts.append(
            "deletes the copy it created"
            if count == 1
            else f"deletes the {count:,} copies it created"
        )
    if not parts:
        return "Changes nothing."
    text = ", ".join(parts[:-1]) + (" and " if len(parts) > 1 else "") + parts[-1]
    return text[0].upper() + text[1:] + "."


def _binder_name_taken(session: Session, name: str) -> bool:
    folded = name.casefold()
    return any(
        binder.name.casefold() == folded for binder in session.exec(select(Binder)).all()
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
    binder = entry.payload.get("binder")
    if binder and _binder_name_taken(session, binder["name"]):
        return (
            f"A binder named {binder['name']} exists again. Rename it, then undo."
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
    if "binder" in payload:
        row = payload["binder"]
        if session.get(Binder, row["id"]) is not None:
            raise inconsistent(f"binder {row['id']} exists.")
        session.add(Binder(**row))
        session.flush()

    for row in payload.get("deleted", []):
        if session.get(OwnedCopy, row["id"]) is not None:
            raise inconsistent(f"copy {row['id']} exists.")
        if session.get(Printing, row["printing_id"]) is None:
            raise inconsistent("a printing of these copies is gone.")
        values = {field: from_json(field, row[field]) for field in COPY_FIELDS}
        if values["binder_id"] is not None and session.get(Binder, values["binder_id"]) is None:
            values["binder_id"] = None
        session.add(OwnedCopy(id=row["id"], **values))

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
