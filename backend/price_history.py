"""Price history (AP 6.1): on each day of the catalog, the prices of the
printings you own and the collection's value.

A day is the date of the catalog's prices (Scryfall's bulk data), recorded
after each catalog sync; a sync on the same day records it again, with the
copies you have then. Days exist only when the backend ran: a gap in the
curve is a day without it.
"""

from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlmodel import Session, col, select

import price_alerts
from database import get_session
from models import Card, CollectionValue, OwnedCopy, PriceSnapshot, Printing
from schemas import CollectionValueRead, PriceMover, PriceMovers, PricePoint
from services.pricing import current_euro_price

router = APIRouter(prefix="/prices", tags=["prices"])

MOVERS_SHOWN = 10


def record_prices(session: Session, day: date) -> None:
    """Keeps the day's prices of the printings you own and the collection's
    value; the caller commits."""
    printings = {
        printing.id: printing
        for printing in session.exec(
            select(Printing).where(col(Printing.id).in_(select(OwnedCopy.printing_id)))
        ).all()
    }
    kept = {
        snapshot.printing_id: snapshot
        for snapshot in session.exec(select(PriceSnapshot).where(PriceSnapshot.day == day)).all()
    }
    for printing_id, printing in printings.items():
        snapshot = kept.get(printing_id) or PriceSnapshot(printing_id=printing_id, day=day)
        snapshot.eur_price = printing.eur_price
        snapshot.eur_foil_price = printing.eur_foil_price
        snapshot.eur_etched_price = printing.eur_etched_price
        session.add(snapshot)

    value, copies, unpriced = Decimal("0"), 0, 0
    for printing_id, finish in session.exec(select(OwnedCopy.printing_id, OwnedCopy.finish)).all():
        copies += 1
        price = current_euro_price(printings[printing_id], finish)
        if price is None:
            unpriced += 1
        else:
            value += price
    row = session.get(CollectionValue, day) or CollectionValue(day=day, value=value, copies=0, unpriced=0)
    row.value, row.copies, row.unpriced = value, copies, unpriced
    session.add(row)
    # The prices are the day's: price alerts that they meet fire (AP 6.2).
    price_alerts.check_alerts(session, day)


def price_day(bulk_updated_at: str) -> date:
    """The day of a catalog's prices: "2026-11-28T09:12:44.512+00:00"."""
    return date.fromisoformat(bulk_updated_at[:10])


def as_float(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


@router.get("/collection", response_model=list[CollectionValueRead])
def collection_values(session: Session = Depends(get_session)):
    """The collection's value on each day there is one, oldest first."""
    return [
        CollectionValueRead(day=row.day, value=float(row.value), copies=row.copies, unpriced=row.unpriced)
        for row in session.exec(select(CollectionValue).order_by(CollectionValue.day)).all()
    ]


@router.get("/printings/{printing_id}", response_model=list[PricePoint])
def printing_prices(printing_id: int, session: Session = Depends(get_session)):
    """A printing's prices day by day, oldest first (none: never owned)."""
    if session.get(Printing, printing_id) is None:
        raise HTTPException(status_code=404, detail="Printing not found.")
    return [
        PricePoint(
            day=row.day,
            eur=as_float(row.eur_price),
            eur_foil=as_float(row.eur_foil_price),
            eur_etched=as_float(row.eur_etched_price),
        )
        for row in session.exec(
            select(PriceSnapshot)
            .where(PriceSnapshot.printing_id == printing_id)
            .order_by(PriceSnapshot.day)
        ).all()
    ]


@router.get("/movers", response_model=PriceMovers)
def price_movers(
    days: int | None = Query(default=None, ge=1, le=36_600),
    session: Session = Depends(get_session),
):
    """What your copies gained and lost, by printing and finish: the latest
    day against the last one at least `days` before it, else (or without
    `days`) the first day there is. Proxies are worth nothing, so they never
    move."""
    latest = session.exec(select(func.max(PriceSnapshot.day))).one()
    if latest is None:
        return PriceMovers()
    since = (
        session.exec(
            select(func.max(PriceSnapshot.day)).where(PriceSnapshot.day <= latest - timedelta(days=days))
        ).one()
        if days is not None
        else None
    ) or session.exec(select(func.min(PriceSnapshot.day))).one()
    if since is None or since >= latest:
        return PriceMovers(day=latest)

    snapshots = {
        (row.printing_id, row.day): row
        for row in session.exec(
            select(PriceSnapshot).where(col(PriceSnapshot.day).in_([since, latest]))
        ).all()
    }
    held: dict[tuple[int, str], int] = {}
    for printing_id, finish in session.exec(select(OwnedCopy.printing_id, OwnedCopy.finish)).all():
        held[(printing_id, finish)] = held.get((printing_id, finish), 0) + 1
    rows = {
        printing.id: (printing, card)
        for printing, card in session.exec(
            select(Printing, Card)
            .join(Card, col(Card.id) == Printing.card_id)
            .where(col(Printing.id).in_({printing_id for printing_id, _ in held}))
        ).all()
    }

    movers = []
    for (printing_id, finish), copies in held.items():
        then, now = snapshots.get((printing_id, since)), snapshots.get((printing_id, latest))
        if then is None or now is None:
            continue
        price_then, price_now = current_euro_price(then, finish), current_euro_price(now, finish)
        if price_then is None or price_now is None or price_then == price_now:
            continue
        printing, card = rows[printing_id]
        movers.append(
            PriceMover(
                printing_id=printing_id,
                card_name=card.name,
                set_code=printing.set_code,
                collector_number=printing.collector_number,
                image_uri=printing.image_uri,
                finish=finish,
                copies=copies,
                price_then=float(price_then),
                price_now=float(price_now),
                total_change=float((price_now - price_then) * copies),
                percent=float((price_now - price_then) / price_then * 100) if price_then else None,
            )
        )
    movers.sort(key=lambda mover: mover.total_change)
    return PriceMovers(
        day=latest,
        since=since,
        gainers=[mover for mover in reversed(movers) if mover.total_change > 0][:MOVERS_SHOWN],
        losers=[mover for mover in movers if mover.total_change < 0][:MOVERS_SHOWN],
    )
