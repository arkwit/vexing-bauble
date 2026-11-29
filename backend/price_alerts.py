"""Price alerts (AP 6.2): a threshold for a printing's price in a finish.

"above" and "below" fire when the price reaches the threshold in euros,
"change" when it moved by the threshold in percent from the price it was set
at. They are checked with each catalog update (price_history.record_prices)
and fire once: the app shows a fired alert when it opens, until it is
dismissed (deleted) or set to watch again from the price then (the app offers
that for a change only: a price still above or below would fire again).
"""

from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlmodel import Session, col, select

from database import get_session
from models import Card, PriceAlert, Printing
from schemas import PriceAlertCreate, PriceAlertRead
from services.pricing import current_euro_price

router = APIRouter(prefix="/alerts", tags=["alerts"])


def met(alert: PriceAlert, price: Decimal | None) -> bool:
    if price is None:
        return False
    if alert.kind == "above":
        return price >= alert.threshold
    if alert.kind == "below":
        return price <= alert.threshold
    reference = alert.reference_price
    return bool(reference) and abs(price - reference) / reference * 100 >= alert.threshold


def check_alerts(session: Session, day: date) -> None:
    """Fires the alerts the printings' prices now meet, as of `day`; the
    caller commits."""
    alerts = session.exec(select(PriceAlert).where(col(PriceAlert.triggered_day).is_(None))).all()
    printings = {
        printing.id: printing
        for printing in session.exec(
            select(Printing).where(col(Printing.id).in_({alert.printing_id for alert in alerts}))
        ).all()
    }
    for alert in alerts:
        price = current_euro_price(printings[alert.printing_id], alert.finish)
        if met(alert, price):
            alert.triggered_day, alert.triggered_price = day, price
            session.add(alert)


def as_float(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def read(alert: PriceAlert, printing: Printing, card: Card) -> PriceAlertRead:
    return PriceAlertRead(
        id=alert.id,
        printing_id=printing.id,
        card_name=card.name,
        set_code=printing.set_code,
        collector_number=printing.collector_number,
        image_uri=printing.image_uri,
        finish=alert.finish,
        kind=alert.kind,
        threshold=float(alert.threshold),
        reference_price=as_float(alert.reference_price),
        current_price=as_float(current_euro_price(printing, alert.finish)),
        created_at=alert.created_at,
        triggered_day=alert.triggered_day,
        triggered_price=as_float(alert.triggered_price),
    )


def get_alert(session: Session, alert_id: int) -> PriceAlert:
    alert = session.get(PriceAlert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Price alert not found.")
    return alert


def read_one(session: Session, alert: PriceAlert) -> PriceAlertRead:
    printing = session.get(Printing, alert.printing_id)
    return read(alert, printing, session.get(Card, printing.card_id))


@router.get("", response_model=list[PriceAlertRead])
def list_alerts(printing_id: int | None = Query(default=None), session: Session = Depends(get_session)):
    """All alerts (or a printing's): fired ones first, then by card."""
    query = (
        select(PriceAlert, Printing, Card)
        .join(Printing, col(Printing.id) == PriceAlert.printing_id)
        .join(Card, col(Card.id) == Printing.card_id)
    )
    if printing_id is not None:
        query = query.where(PriceAlert.printing_id == printing_id)
    rows = session.exec(query).all()
    rows = sorted(rows, key=lambda row: (row[0].triggered_day is None, row[2].name, row[0].id))
    return [read(alert, printing, card) for alert, printing, card in rows]


@router.post("", response_model=PriceAlertRead, status_code=201)
def add_alert(data: PriceAlertCreate, session: Session = Depends(get_session)):
    printing = session.get(Printing, data.printing_id)
    if printing is None:
        raise HTTPException(status_code=404, detail="Printing not found.")
    reference = current_euro_price(printing, data.finish)
    if data.kind == "change" and not reference:
        raise HTTPException(
            status_code=422,
            detail=f"There is no {data.finish.lower()} price to measure a change from.",
        )
    alert = PriceAlert(
        printing_id=printing.id,
        finish=data.finish,
        kind=data.kind,
        threshold=data.threshold,
        reference_price=reference,
        created_at=datetime.now(timezone.utc),
    )
    session.add(alert)
    session.commit()
    session.refresh(alert)
    return read_one(session, alert)


@router.post("/{alert_id}/rearm", response_model=PriceAlertRead)
def rearm_alert(alert_id: int, session: Session = Depends(get_session)):
    """Watches again, a change from the price now."""
    alert = get_alert(session, alert_id)
    printing = session.get(Printing, alert.printing_id)
    reference = current_euro_price(printing, alert.finish)
    # As when adding one: without a price, a change would never fire.
    if alert.kind == "change" and not reference:
        raise HTTPException(
            status_code=422,
            detail=f"There is no {alert.finish.lower()} price now to measure a change from.",
        )
    alert.triggered_day = alert.triggered_price = None
    alert.reference_price = reference
    session.add(alert)
    session.commit()
    session.refresh(alert)
    return read_one(session, alert)


@router.delete("/{alert_id}", status_code=204)
def delete_alert(alert_id: int, session: Session = Depends(get_session)):
    session.delete(get_alert(session, alert_id))
    session.commit()
    return Response(status_code=204)
