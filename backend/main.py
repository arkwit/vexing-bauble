import asyncio
from datetime import date
import os
import shutil
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from anyio import from_thread
from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select
import httpx

import activity
import card_names
import decks
import locations
import price_alerts
import price_history
import proxies
from backup import create_backup_archive
from database import create_db_and_tables, get_session
from models import (
    Card,
    DeckEntry,
    Location,
    OwnedCopy,
    Printing,
)
from schemas import (
    LocationCreate,
    LocationRead,
    LocationUpdate,
    CardCreate,
    CardRead,
    PrintingCreate,
    PrintingRead,
    OwnedCopyCreate,
    OwnedCopyRead,
    OwnedCopyUpdate,
    BulkCopyDelete,
    BulkCopyUpdate,
    ActivityRead,
    CardCollectionRead,
    CollectionFingerprint,
    DeckConversion,
    LoanCreate,
    ManaBoxImportRequest,
)
from services.scryfall import (
    get_card_by_id,
    get_cards_by_ids,
)
from services.scryfall_catalog import (
    card_filter_data,
    get_catalog_status,
    initialize_catalog_status,
    mark_catalog_sync_starting,
    oracle_identity,
    printing_filter_data,
    sync_scryfall_catalog,
)
from services.pricing import current_euro_price, euro_prices_from_scryfall

catalog_sync_task: asyncio.Task[None] | None = None


def start_catalog_sync() -> dict:
    global catalog_sync_task
    if catalog_sync_task is None or catalog_sync_task.done():
        mark_catalog_sync_starting()
        catalog_sync_task = asyncio.create_task(sync_scryfall_catalog())
    return get_catalog_status()


# Scryfall updates its prices daily; a backend that keeps running checks
# again, so that each day it runs gets its prices (AP 6.1).
CATALOG_REFRESH_SECONDS = 6 * 60 * 60
catalog_refresh_task: asyncio.Task[None] | None = None


async def refresh_catalog_regularly() -> None:
    while True:
        await asyncio.sleep(CATALOG_REFRESH_SECONDS)
        # A missing catalog (or one failing to download) waits for the button.
        if get_catalog_status().get("status") == "ready":
            start_catalog_sync()


DUPLICATE_LOCATION_NAME = locations.DUPLICATE_LOCATION_NAME
normalize_location_name = locations.normalize_location_name


def validate_location_id(session: Session, location_id: int | None) -> None:
    if location_id is not None and session.get(Location, location_id) is None:
        raise HTTPException(status_code=404, detail="Location not found.")


def check_borrower(
    session: Session, borrower: str, exclude_location_id: int | None = None
) -> str:
    """`borrower` trimmed; one open loan per person, so that lending more
    cards to them has one place to go."""
    borrower = borrower.strip()
    if not borrower:
        raise HTTPException(status_code=422, detail="Say to whom the cards are lent.")
    other = locations.open_loan_to(session, borrower, exclude_location_id)
    if other is not None:
        raise HTTPException(
            status_code=409,
            detail=f"{other.borrower} has an open loan already: {other.name}.",
        )
    return borrower


def commit_location(session: Session, location: Location) -> None:
    session.add(location)
    try:
        session.commit()
    except IntegrityError:
        # The UNIQUE constraint on the name caught a duplicate that the check
        # above missed, e.g. one created by a concurrent request.
        session.rollback()
        raise HTTPException(status_code=409, detail=DUPLICATE_LOCATION_NAME)
    session.refresh(location)


def get_art_crop_uri(printing: Printing) -> str | None:
    if printing.art_crop_uri:
        return printing.art_crop_uri
    if printing.image_uri and "/normal/" in printing.image_uri:
        return printing.image_uri.replace("/normal/", "/art_crop/", 1)
    return None


def validate_cover_printing_id(
    session: Session, printing_id: int | None
) -> None:
    if printing_id is not None and session.get(Printing, printing_id) is None:
        raise HTTPException(status_code=404, detail="Cover printing not found.")


def serialize_location(session: Session, location: Location) -> LocationRead:
    cover_printing = (
        session.get(Printing, location.cover_printing_id)
        if location.cover_printing_id is not None
        else None
    )
    cover_card = (
        session.get(Card, cover_printing.card_id)
        if cover_printing is not None
        else None
    )
    if location.id is None:
        raise HTTPException(status_code=500, detail="Location has no database ID.")

    return LocationRead(
        id=location.id,
        name=location.name,
        color=location.color,
        kind=location.kind,
        storage_type=location.storage_type,
        format=location.format,
        notes=location.notes,
        borrower=location.borrower,
        lent_at=location.lent_at,
        cover_printing_id=location.cover_printing_id,
        cover_image_uri=get_art_crop_uri(cover_printing)
        if cover_printing is not None
        else None,
        cover_card_name=cover_card.name if cover_card is not None else None,
        cover_set_code=cover_printing.set_code if cover_printing is not None else None,
        cover_collector_number=(
            cover_printing.collector_number if cover_printing is not None else None
        ),
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    global catalog_refresh_task
    create_db_and_tables()
    # The performance measurements (scripts/perf) turn the automatic catalog
    # sync off: it would write to the database while they measure.
    automatic_sync = os.environ.get("VEXING_BAUBLE_CATALOG_SYNC") != "off"
    if initialize_catalog_status() and automatic_sync:
        start_catalog_sync()
    if automatic_sync:
        catalog_refresh_task = asyncio.create_task(refresh_catalog_regularly())

    yield

    for task in (catalog_refresh_task, catalog_sync_task):
        if task and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

app = FastAPI(lifespan=lifespan)
app.include_router(decks.router)
app.include_router(card_names.router)
app.include_router(proxies.router)
app.include_router(price_history.router)
app.include_router(price_alerts.router)


# app.get(adress) -> handle GET request to adress
@app.get("/")
def root():
    return {"message": "Hello from my API"}


@app.get("/health")
def health():
    return {"status": "running"}


@app.get("/locations", response_model=list[LocationRead])
def get_locations(session: Session = Depends(get_session)):
    locations = session.exec(select(Location).order_by(Location.name)).all()
    return [serialize_location(session, location) for location in locations]


@app.post("/locations", response_model=LocationRead, status_code=201)
def create_location(
    location_data: LocationCreate, session: Session = Depends(get_session)
):
    validate_cover_printing_id(session, location_data.cover_printing_id)
    is_deck = location_data.kind == locations.DECK
    is_lent = location_data.kind == locations.LENT
    borrower = check_borrower(session, location_data.borrower or "") if is_lent else None
    location = Location(
        name=normalize_location_name(session, location_data.name),
        color=location_data.color,
        cover_printing_id=location_data.cover_printing_id,
        kind=location_data.kind,
        storage_type=location_data.storage_type
        if location_data.kind == locations.STORAGE
        else None,
        format=location_data.format if is_deck else None,
        notes=location_data.notes,
        borrower=borrower,
        lent_at=(location_data.lent_at or date.today()) if is_lent else None,
    )
    commit_location(session, location)
    return serialize_location(session, location)


@app.put("/locations/{location_id}", response_model=LocationRead)
def update_location(
    location_id: int,
    location_data: LocationUpdate,
    session: Session = Depends(get_session),
):
    location = session.get(Location, location_id)
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found.")

    if location_data.kind not in (None, location.kind):
        raise HTTPException(
            status_code=422, detail="A location cannot change its kind."
        )
    validate_cover_printing_id(session, location_data.cover_printing_id)
    is_deck = location.kind == locations.DECK
    is_storage = location.kind == locations.STORAGE
    location.name = normalize_location_name(
        session, location_data.name, exclude_location_id=location_id
    )
    location.color = location_data.color
    location.cover_printing_id = location_data.cover_printing_id
    # Fields the request leaves out stay as they are: the location dialog
    # knows nothing of a deck's format or notes.
    sent = location_data.model_fields_set
    if is_storage and "storage_type" in sent:
        location.storage_type = location_data.storage_type
    if location.kind == locations.LENT:
        if "borrower" in sent:
            location.borrower = check_borrower(
                session, location_data.borrower or "", exclude_location_id=location_id
            )
        if "lent_at" in sent and location_data.lent_at is not None:
            location.lent_at = location_data.lent_at
    if is_deck and "format" in sent:
        location.format = location_data.format
    if "notes" in sent:
        location.notes = location_data.notes
    commit_location(session, location)
    return serialize_location(session, location)


@app.post("/locations/{location_id}/convert-to-deck", response_model=LocationRead)
def convert_to_deck(
    location_id: int,
    request: DeckConversion,
    session: Session = Depends(get_session),
):
    """Turns a storage location into a deck. Its copies stay where they are
    and become the deck list: one entry per card and printing."""
    location = session.get(Location, location_id)
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found.")
    if location.kind != locations.STORAGE:
        raise HTTPException(
            status_code=422,
            detail="This is a deck already."
            if location.kind == locations.DECK
            else "Only storage locations can become decks.",
        )
    if request.home_location_id is not None:
        home = session.get(Location, request.home_location_id)
        if home is None or home.kind != locations.STORAGE or home.id == location_id:
            raise HTTPException(
                status_code=422, detail="The home must be another storage location."
            )

    copies = session.exec(
        select(OwnedCopy)
        .where(OwnedCopy.location_id == location_id)
        .order_by(OwnedCopy.id)
    ).all()
    counts: dict[int, int] = {}
    for copy in copies:
        counts[copy.printing_id] = counts.get(copy.printing_id, 0) + 1
    printings = {
        printing.id: printing
        for printing in session.exec(
            select(Printing).where(Printing.id.in_(list(counts)))
        ).all()
    }
    session.add_all(
        DeckEntry(
            deck_id=location_id,
            card_id=printings[printing_id].card_id,
            printing_id=printing_id,
            quantity=quantity,
        )
        for printing_id, quantity in counts.items()
    )

    # Its copies, and copies in other decks or on loan that call it home: a
    # home is a storage location, so theirs becomes the deck's home too.
    elsewhere = session.exec(
        select(OwnedCopy)
        .where(OwnedCopy.home_location_id == location_id)
        .order_by(OwnedCopy.id)
    ).all()
    # Logged first: the log keeps the storage type the location had.
    changes = [
        (copy, activity.apply_changes(copy, {"home_location_id": request.home_location_id}))
        for copy in [*copies, *elsewhere]
    ]
    summary = f"Turned {location.name} into a deck"
    if copies:
        cards = "1 card" if len(copies) == 1 else f"{len(copies):,} cards"
        summary += f" ({cards} in its list)"
    activity.record(
        session, "location_convert", summary, updated=changes, converted=location
    )
    location.kind = locations.DECK
    location.storage_type = None
    location.format = request.format
    session.add(location)
    session.commit()
    session.refresh(location)
    return serialize_location(session, location)


def remove_location(session: Session, location: Location) -> str:
    """Deletes a location (not committed) and logs it. Copies in it go back
    to their home if it is a deck or a loan, otherwise nowhere; a deck's list
    goes along. Returns the summary."""
    location_id = location.id

    def count(number: int) -> str:
        return "1 copy" if number == 1 else f"{number:,} copies"

    inside = session.exec(
        select(OwnedCopy).where(OwnedCopy.location_id == location_id)
    ).all()
    changes = []
    went_home = 0
    for copy in inside:
        # Only ever into storage, even should a home have become something
        # else; then the copy is better unassigned.
        target = (
            locations.way_home(session, copy) if location.kind != locations.STORAGE else None
        )
        went_home += target is not None
        values = locations.placement(session, copy, target)
        changes.append((copy, activity.apply_changes(copy, values)))
        session.add(copy)
    # Copies in decks or loans that call it home now have none.
    for copy in session.exec(
        select(OwnedCopy).where(OwnedCopy.home_location_id == location_id)
    ).all():
        changes.append((copy, activity.apply_changes(copy, {"home_location_id": None})))
        session.add(copy)

    # A deck's list goes with it (and comes back on undo).
    deck = decks.list_rows(session, location_id)

    details = []
    if location.kind == locations.STORAGE:
        action = "location_delete"
        summary = f"Deleted the location {location.name}"
        if inside:
            details.append(f"{count(len(inside))} now unassigned")
    else:
        if location.kind == locations.LENT:
            action = "loan_return"
            summary = f"{location.borrower} returned {count(len(inside))}"
        else:
            action = "location_delete"
            summary = f"Deleted the deck {location.name}"
        if went_home:
            details.append(f"{count(went_home)} back in storage")
        if len(inside) > went_home:
            details.append(f"{count(len(inside) - went_home)} now unassigned")
    if details:
        summary += f" ({', '.join(details)})"
    activity.record(
        session, action, summary, updated=changes, location=location, deck=deck
    )
    session.flush()
    decks.delete_rows(session, deck)
    session.delete(location)
    return summary


@app.delete("/locations/{location_id}")
def delete_location(location_id: int, session: Session = Depends(get_session)):
    location = session.get(Location, location_id)
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found.")
    summary = remove_location(session, location)
    session.commit()
    return {"message": summary}


@app.post("/locations/{location_id}/return")
def return_loan(location_id: int, session: Session = Depends(get_session)):
    """The borrower gave the cards back: they go home, and the loan ends."""
    location = session.get(Location, location_id)
    if location is None:
        raise HTTPException(status_code=404, detail="Location not found.")
    if location.kind != locations.LENT:
        raise HTTPException(status_code=422, detail="Only lent cards can be returned.")
    summary = remove_location(session, location)
    session.commit()
    return {"message": summary}


@app.post("/loans", response_model=LocationRead)
def lend_copies(request: LoanCreate, session: Session = Depends(get_session)):
    """Lends copies to someone. An open loan to the same person (whatever the
    case) takes them in; otherwise a new one starts."""
    borrower = request.borrower.strip()
    if not borrower:
        raise HTTPException(status_code=422, detail="Say to whom the cards are lent.")
    copy_ids = list(dict.fromkeys(request.copy_ids))
    copies = session.exec(select(OwnedCopy).where(OwnedCopy.id.in_(copy_ids))).all()
    if len(copies) != len(copy_ids):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")

    loan = locations.open_loan_to(session, borrower)
    created = None
    if loan is None:
        taken = {location.name.casefold() for location in session.exec(select(Location)).all()}
        base = f"Lent to {borrower}"
        name = base[:80]
        number = 2
        while name.casefold() in taken:
            suffix = f" ({number})"
            name = base[: 80 - len(suffix)].rstrip() + suffix
            number += 1
        loan = created = Location(
            name=name,
            color="#d4a246",
            kind=locations.LENT,
            borrower=borrower,
            lent_at=request.lent_at or date.today(),
        )
        session.add(loan)
        session.flush()

    changes = []
    for copy in copies:
        values = locations.placement(session, copy, loan.id)
        before = activity.apply_changes(copy, values)
        session.add(copy)
        if before:
            changes.append((copy, before))
    if changes:
        activity.record(
            session,
            "lend",
            # As the loan spells it: "max" lends to the open loan to "Max".
            activity.summarize(
                session,
                [copy.printing_id for copy, _ in changes],
                "Lent",
                f" to {loan.borrower}",
            ),
            updated=changes,
            created_location=created,
        )
    session.commit()
    session.refresh(loan)
    return serialize_location(session, loan)


@app.get("/cards", response_model=list[CardRead])
def get_cards(session: Session = Depends(get_session)):
    statement = select(Card)
    cards = session.exec(statement).all()

    return cards


@app.post("/cards", response_model=CardRead)
def create_card(
    card_data: CardCreate, session: Session = Depends(get_session)
):
    existing_card = session.exec(
        select(Card).where(Card.oracle_id == card_data.oracle_id)
    ).first()

    if existing_card:
        raise HTTPException(
            status_code=409, detail="This card already exists."
        )

    # convert to db object
    new_card = Card(**card_data.model_dump())

    # add to db session
    session.add(new_card)

    # save changes
    session.commit()

    # refresh to get id
    session.refresh(new_card)

    return new_card


@app.get("/printings", response_model=list[PrintingRead])
def get_printings(session: Session = Depends(get_session)):
    statement = select(Printing)
    printings = session.exec(statement).all()

    return printings


@app.get("/cards/{card_id}/printings", response_model=list[PrintingRead])
def get_card_printings(card_id: int, session: Session = Depends(get_session)):

    card = session.get(Card, card_id)

    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")

    statement = select(Printing).where(Printing.card_id == card_id)

    return session.exec(statement).all()


@app.post("/printings", response_model=PrintingRead)
def create_printing(
    printing_data: PrintingCreate, session: Session = Depends(get_session)
):

    # Check whether the referenced card exists
    card = session.get(Card, printing_data.card_id)

    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")

    # Check for duplicate Scryfall IDs
    existing = session.exec(
        select(Printing).where(
            Printing.scryfall_id == printing_data.scryfall_id
        )
    ).first()

    if existing:
        raise HTTPException(
            status_code=409, detail="This printing already exists."
        )

    new_printing = Printing(**printing_data.model_dump())

    session.add(new_printing)
    session.commit()
    session.refresh(new_printing)

    return new_printing


# Retrieve all physical copies
@app.get("/copies", response_model=list[OwnedCopyRead])
def get_copies(session: Session = Depends(get_session)):

    statement = select(OwnedCopy)

    return session.exec(statement).all()


# Retrieve a specific physical copy
@app.get("/copies/{copy_id}", response_model=OwnedCopyRead)
def get_copy(copy_id: int, session: Session = Depends(get_session)):

    copy = session.get(OwnedCopy, copy_id)

    if copy is None:
        raise HTTPException(status_code=404, detail="Copy not found.")

    return copy


@app.post("/copies/bulk-delete")
def delete_copies(
    request: BulkCopyDelete, session: Session = Depends(get_session)
):
    copy_ids = list(dict.fromkeys(request.copy_ids))
    copies = session.exec(
        select(OwnedCopy).where(OwnedCopy.id.in_(copy_ids))
    ).all()

    if len(copies) != len(copy_ids):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")

    summary = activity.summarize(
        session,
        [copy.printing_id for copy in copies],
        "Deleted",
        f" ({request.reason})" if request.reason else "",
    )
    activity.record(session, "delete", summary, deleted=copies)
    for copy in copies:
        session.delete(copy)

    session.commit()

    return {"deleted": len(copies)}


@app.post("/copies/sell")
def sell_copies(request: BulkCopyDelete, session: Session = Depends(get_session)):
    """Sold or traded away (AP 6.3): the copies leave the collection, with a
    History entry that brings them back."""
    copy_ids = list(dict.fromkeys(request.copy_ids))
    copies = session.exec(select(OwnedCopy).where(OwnedCopy.id.in_(copy_ids))).all()
    if len(copies) != len(copy_ids):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")
    summary = activity.summarize(session, [copy.printing_id for copy in copies], "Sold")
    activity.record(session, "sell", summary, deleted=copies)
    for copy in copies:
        session.delete(copy)
    session.commit()
    return {"message": summary}


@app.put("/copies/bulk", response_model=list[OwnedCopyRead])
def update_copies(
    request: BulkCopyUpdate, session: Session = Depends(get_session)
):
    copy_ids = list(dict.fromkeys(request.copy_ids))
    update_data = request.model_dump(
        exclude={"copy_ids"}, exclude_unset=True
    )
    update_data = {
        key: value
        for key, value in update_data.items()
        if value is not None or key == "location_id"
    }

    if not update_data:
        raise HTTPException(
            status_code=422, detail="Provide at least one field to update."
        )

    if any(isinstance(value, str) and not value.strip() for value in update_data.values()):
        raise HTTPException(
            status_code=422, detail="Updated fields cannot be empty."
        )

    if "location_id" in update_data:
        validate_location_id(session, update_data["location_id"])

    copies = session.exec(
        select(OwnedCopy).where(OwnedCopy.id.in_(copy_ids))
    ).all()

    if len(copies) != len(copy_ids):
        raise HTTPException(status_code=404, detail="One or more copies were not found.")

    changes = []
    for copy in copies:
        values = locations.with_placement(session, copy, update_data)
        before = activity.apply_changes(copy, values)
        session.add(copy)
        if before:
            changes.append((copy, before))

    if changes:
        if set(update_data) == {"location_id"}:
            location = (
                session.get(Location, update_data["location_id"])
                if update_data["location_id"] is not None
                else None
            )
            verb, suffix = ("Moved", f" to {location.name}") if location else ("Unassigned", "")
        elif set(update_data) == {"for_trade"}:
            verb, suffix = (
                ("Marked", " for trade") if update_data["for_trade"] else ("Took", " off the trade list")
            )
        else:
            fields = sorted(
                {field for _, before in changes for field in before}
                - {"home_location_id"}
            )
            verb, suffix = f"Changed {activity.describe_fields(fields)} of", ""
        versions = decks.follow_copies(session, changes)
        summary = activity.summarize(
            session, [copy.printing_id for copy, _ in changes], verb, suffix
        ) + decks.versions_text(versions)
        activity.record(session, "edit", summary, updated=changes, entry_printings=versions)

    session.commit()
    for copy in copies:
        session.refresh(copy)

    return copies


# Retrieve all physical copies of a printing
@app.get("/printings/{printing_id}/copies", response_model=list[OwnedCopyRead])
def get_printing_copies(
    printing_id: int, session: Session = Depends(get_session)
):

    printing = session.get(Printing, printing_id)

    if printing is None:
        raise HTTPException(status_code=404, detail="Printing not found.")

    statement = select(OwnedCopy).where(OwnedCopy.printing_id == printing_id)

    return session.exec(statement).all()


# Create a physical copy
@app.post("/printings/{printing_id}/copies", response_model=OwnedCopyRead)
def create_copy(
    printing_id: int,
    copy_data: OwnedCopyCreate,
    session: Session = Depends(get_session),
):

    printing = session.get(Printing, printing_id)

    if printing is None:
        raise HTTPException(status_code=404, detail="Printing not found.")

    if copy_data.printing_id != printing_id:
        raise HTTPException(
            status_code=400, detail="Printing ID does not match the URL."
        )

    validate_location_id(session, copy_data.location_id)
    copy_values = copy_data.model_dump()
    if copy_values["purchase_price"] is None:
        copy_values["purchase_price"] = current_euro_price(
            printing, copy_data.finish
        )
    new_copy = OwnedCopy(**copy_values)

    session.add(new_copy)
    session.flush()
    versions = decks.follow_copies(session, [(new_copy, None)])
    activity.record(
        session,
        "add",
        activity.summarize(session, [printing_id], "Added") + decks.versions_text(versions),
        created=[new_copy],
        entry_printings=versions,
    )
    session.commit()
    session.refresh(new_copy)

    return new_copy


# Update a physical copy
@app.put("/copies/{copy_id}", response_model=OwnedCopyRead)
def update_copy(
    copy_id: int,
    copy_data: OwnedCopyUpdate,
    session: Session = Depends(get_session),
):

    existing_copy = session.get(OwnedCopy, copy_id)

    if existing_copy is None:
        raise HTTPException(status_code=404, detail="Copy not found.")

    update_data = copy_data.model_dump(exclude_unset=True)
    if "location_id" in update_data:
        validate_location_id(session, update_data["location_id"])

    values = locations.with_placement(session, existing_copy, update_data)
    before = activity.apply_changes(existing_copy, values)
    session.add(existing_copy)
    if before:
        fields = [field for field in before if field != "home_location_id"]
        verb = f"Changed {activity.describe_fields(fields)} of"
        versions = decks.follow_copies(session, [(existing_copy, before)])
        activity.record(
            session,
            "edit",
            activity.summarize(session, [existing_copy.printing_id], verb)
            + decks.versions_text(versions),
            updated=[(existing_copy, before)],
            entry_printings=versions,
        )
    session.commit()
    session.refresh(existing_copy)

    return existing_copy


# Delete a physical copy
@app.delete("/copies/{copy_id}")
def delete_copy(copy_id: int, session: Session = Depends(get_session)):

    existing_copy = session.get(OwnedCopy, copy_id)

    if existing_copy is None:
        raise HTTPException(status_code=404, detail="Copy not found.")

    activity.record(
        session,
        "delete",
        activity.summarize(session, [existing_copy.printing_id], "Deleted"),
        deleted=[existing_copy],
    )
    session.delete(existing_copy)
    session.commit()

    return {"message": "Copy successfully deleted."}


@app.get("/scryfall/catalog/status")
def scryfall_catalog_status():
    return get_catalog_status()


# async so it runs on the event loop: start_catalog_sync() calls
# asyncio.create_task(), which fails in FastAPI's threadpool for sync endpoints.
@app.post("/scryfall/catalog/sync", status_code=202)
async def retry_scryfall_catalog_sync():
    return start_catalog_sync()


@app.get("/scryfall/search")
def scryfall_search(
    q: str = Query(min_length=2, max_length=255),
    session: Session = Depends(get_session),
):
    status = get_catalog_status()
    if status["status"] != "ready":
        detail = status.get("error") or status.get("message")
        raise HTTPException(
            status_code=503,
            detail=f"Local card catalog is not ready. {detail}",
        )

    query = q.strip()
    if len(query) < 2:
        raise HTTPException(
            status_code=422,
            detail="Enter at least two characters to search.",
        )

    if len(query) < 3:
        escaped_query = (
            query.replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        matching_cards = select(Card).where(
            Card.name.collate("NOCASE").like(
                f"{escaped_query}%", escape="\\"
            )
        )
    else:
        escaped_query = query.replace('"', '""')
        match_query = f'"{escaped_query}"'
        matching_card_ids = (
            select(text("rowid"))
            .select_from(text("card_name_search"))
            .where(text("card_name_search MATCH :match_query"))
            .params(match_query=match_query)
        )
        matching_cards = select(Card).where(Card.id.in_(matching_card_ids))

    cards = session.exec(
        matching_cards.order_by(Card.name).limit(24)
    ).all()

    return {
        "data": [
            {
                "id": card.latest_scryfall_id or card.oracle_id,
                "oracle_id": card.oracle_id,
                "name": card.name,
                "type_line": card.type_line,
                "set": card.latest_set_code or "",
                "set_name": card.latest_set_name or "",
                "collector_number": card.latest_collector_number or "",
                "rarity": card.latest_rarity or "",
                "released_at": card.latest_released_at,
                "finishes": [
                    finish
                    for finish in (card.latest_finishes or "").split(",")
                    if finish
                ],
            }
            for card in cards
        ]
    }


@app.get("/scryfall/printings/{oracle_id}")
def scryfall_printings(
    oracle_id: str, session: Session = Depends(get_session)
):
    card = session.exec(
        select(Card).where(Card.oracle_id == oracle_id)
    ).first()
    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")

    printings = session.exec(
        select(Printing)
        .where(Printing.card_id == card.id)
        .order_by(
            Printing.released_at.desc(),
            Printing.set_code,
            Printing.collector_number,
        )
    ).all()

    return {
        "data": [
            {
                "printing_id": printing.id,
                "id": printing.scryfall_id,
                "oracle_id": card.oracle_id,
                "name": card.name,
                "set": printing.set_code,
                "set_name": printing.set_name or printing.set_code.upper(),
                "collector_number": printing.collector_number,
                "rarity": printing.rarity or "",
                "released_at": printing.released_at,
                "finishes": [
                    finish
                    for finish in (printing.finish_options or "").split(",")
                    if finish
                ],
                "image_uris": {
                    size: uri
                    for size, uri in (
                        ("normal", printing.image_uri),
                        ("small", printing.small_image_uri),
                        ("art_crop", get_art_crop_uri(printing)),
                    )
                    if uri
                },
                "prices": {
                    "eur": printing.eur_price,
                    "eur_foil": printing.eur_foil_price,
                    "eur_etched": printing.eur_etched_price,
                },
                "lang": printing.language,
            }
            for printing in printings
        ]
    }


# The import endpoints are sync so FastAPI runs their database work in the
# threadpool instead of on the event loop; only the Scryfall requests are
# handed back to the loop with from_thread.run().
@app.post("/scryfall/import/{scryfall_id}")
def import_scryfall_printing(
    scryfall_id: str, session: Session = Depends(get_session)
):
    printing = session.exec(
        select(Printing).where(Printing.scryfall_id == scryfall_id)
    ).first()
    if printing is not None:
        card = session.get(Card, printing.card_id)
        if card is None:
            raise HTTPException(
                status_code=500, detail="Printing has no card identity."
            )
        return {
            "message": "Printing already exists.",
            "card_id": card.id,
            "printing": PrintingRead.model_validate(printing),
        }

    # Step 1: Retrieve the printing from Scryfall
    try:
        scryfall_card = from_thread.run(get_card_by_id, scryfall_id)

    except httpx.HTTPStatusError as error:

        if error.response.status_code == 404:
            raise HTTPException(
                status_code=404, detail="Printing not found on Scryfall."
            )

        raise HTTPException(
            status_code=502,
            detail="Scryfall returned an unsuccessful response.",
        )

    except httpx.RequestError:

        raise HTTPException(
            status_code=502, detail="Could not connect to Scryfall."
        )

    # Step 2: Extract the card identity
    identity = oracle_identity(scryfall_card)

    if identity is None:
        raise HTTPException(
            status_code=422, detail="This Scryfall object has no Oracle ID."
        )
    oracle_id = identity["oracle_id"]

    # Step 3: Find or create the card identity
    card = session.exec(
        select(Card).where(Card.oracle_id == oracle_id)
    ).first()

    if card is None:

        card = Card(
            oracle_id=oracle_id,
            name=identity["name"],
            mana_cost=identity.get("mana_cost"),
            type_line=identity.get("type_line"),
            oracle_text=identity.get("oracle_text"),
            filter_data=card_filter_data(identity),
        )

        session.add(card)
        session.commit()
        session.refresh(card)
    elif card.filter_data is None:
        card.filter_data = card_filter_data(identity)

    # Step 4: Extract image information
    image_uris = scryfall_card.get("image_uris", {})

    if not image_uris:
        faces = scryfall_card.get("card_faces", [])

        if faces:
            image_uris = faces[0].get("image_uris", {})

    # Step 5: Create the printing
    printing = Printing(
        card_id=card.id,
        scryfall_id=scryfall_id,
        set_code=scryfall_card["set"],
        collector_number=scryfall_card["collector_number"],
        rarity=scryfall_card.get("rarity"),
        image_uri=image_uris.get("normal"),
        small_image_uri=image_uris.get("small"),
        art_crop_uri=image_uris.get("art_crop"),
        set_name=scryfall_card.get("set_name"),
        released_at=scryfall_card.get("released_at"),
        finish_options=",".join(scryfall_card.get("finishes") or []),
        language=scryfall_card.get("lang"),
        filter_data=printing_filter_data(scryfall_card),
        **euro_prices_from_scryfall(scryfall_card),
    )

    session.add(printing)
    session.commit()
    session.refresh(printing)

    return {
        "message": "Printing successfully imported.",
        "card_id": card.id,
        "printing": PrintingRead.model_validate(printing),
    }


@app.get("/collection", response_model=list[CardCollectionRead])
def get_collection(session: Session = Depends(get_session)):
    owned_rows = session.exec(
        select(Card, Printing, OwnedCopy)
        .join(Printing, Printing.card_id == Card.id)
        .join(OwnedCopy, OwnedCopy.printing_id == Printing.id)
        .order_by(
            Card.name,
            Printing.set_code,
            Printing.collector_number,
            OwnedCopy.id,
        )
    ).all()

    collection_by_card: dict[int, dict] = {}
    printings_by_id: dict[int, dict] = {}

    for card, printing, copy in owned_rows:
        if card.id is None or printing.id is None:
            raise HTTPException(
                status_code=500, detail="Collection record has no database ID."
            )

        card_data = collection_by_card.setdefault(
            card.id,
            {
                "id": card.id,
                "oracle_id": card.oracle_id,
                "name": card.name,
                "mana_cost": card.mana_cost,
                "type_line": card.type_line,
                "oracle_text": card.oracle_text,
                "filter_data": card.filter_data,
                "printings": [],
            },
        )
        printing_data = printings_by_id.get(printing.id)
        if printing_data is None:
            printing_data = {
                "id": printing.id,
                "scryfall_id": printing.scryfall_id,
                "set_code": printing.set_code,
                "collector_number": printing.collector_number,
                "set_name": printing.set_name,
                "rarity": printing.rarity,
                "image_uri": printing.image_uri,
                "eur_price": printing.eur_price,
                "eur_foil_price": printing.eur_foil_price,
                "eur_etched_price": printing.eur_etched_price,
                "filter_data": printing.filter_data,
                "copies": [],
            }
            printings_by_id[printing.id] = printing_data
            card_data["printings"].append(printing_data)
        printing_data["copies"].append(copy)

    return list(collection_by_card.values())


@app.get("/activity", response_model=list[ActivityRead])
def get_activity(
    limit: int = Query(default=100, ge=1, le=500),
    session: Session = Depends(get_session),
):
    return activity.list_activity(session, limit)


@app.post("/activity/{activity_id}/undo")
def undo_activity(activity_id: int, session: Session = Depends(get_session)):
    entry = activity.undo(session, activity_id)
    return {"id": entry.id, "summary": entry.summary}


@app.get("/backup")
def download_backup(session: Session = Depends(get_session)):
    database_path = Path(session.get_bind().url.database)
    directory = Path(tempfile.mkdtemp(prefix="vexing-bauble-backup-"))
    try:
        archive = create_backup_archive(database_path, directory)
    except Exception:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    # The temporary directory goes once the response has been sent.
    return FileResponse(
        archive,
        media_type="application/zip",
        filename=archive.name,
        background=BackgroundTask(shutil.rmtree, directory, ignore_errors=True),
    )


def collection_fingerprint(session: Session) -> CollectionFingerprint:
    # Over the same rows as GET /collection, which the client plans against.
    copies, max_copy_id = session.exec(
        select(func.count(OwnedCopy.id), func.max(OwnedCopy.id))
        .select_from(OwnedCopy)
        .join(Printing, Printing.id == OwnedCopy.printing_id)
        .join(Card, Card.id == Printing.card_id)
    ).one()
    return CollectionFingerprint(copies=copies, max_copy_id=max_copy_id)


@app.post("/collection/import")
def import_manabox_collection(
    request: ManaBoxImportRequest, session: Session = Depends(get_session)
):
    # The client only sends what its collection lacked. Had copies been added
    # or deleted since (an earlier attempt that did go through, another tab),
    # importing would duplicate them.
    if (
        request.expected_collection is not None
        and collection_fingerprint(session) != request.expected_collection
    ):
        raise HTTPException(
            status_code=409,
            detail="Your collection changed since this preview was made. The preview now shows the current state; check it and import again.",
        )

    scryfall_ids = list(
        dict.fromkeys(printing.scryfall_id for printing in request.printings)
    )

    # Printings already in the local catalog need no Scryfall request; only the
    # rest (e.g. non-English printings missing from the bulk data) is looked up.
    printings_by_scryfall_id = {
        printing.scryfall_id: printing
        for printing in session.exec(
            select(Printing).where(Printing.scryfall_id.in_(scryfall_ids))
        ).all()
    }
    ids_to_fetch = [
        scryfall_id
        for scryfall_id in scryfall_ids
        if scryfall_id not in printings_by_scryfall_id
    ]

    try:
        scryfall_cards, _ = from_thread.run(get_cards_by_ids, ids_to_fetch)
    except httpx.HTTPStatusError as error:
        status_code = error.response.status_code
        if status_code == 429:
            detail = "Scryfall rate-limited the bulk lookup. Wait a moment and retry."
        else:
            try:
                response_data = error.response.json()
            except ValueError:
                response_data = {}

            upstream_detail = (
                response_data.get("details", "")
                if isinstance(response_data, dict)
                else ""
            )
            detail = f"Scryfall rejected the bulk lookup (HTTP {status_code})."
            if upstream_detail:
                detail = f"{detail} {upstream_detail}"

        raise HTTPException(
            status_code=502,
            detail=detail,
        )
    except httpx.RequestError:
        raise HTTPException(
            status_code=502,
            detail="Could not connect to Scryfall. Check the backend's internet connection and retry.",
        )

    cards_by_scryfall_id = {
        scryfall_card["id"]: scryfall_card for scryfall_card in scryfall_cards
    }
    missing_ids = [
        scryfall_id
        for scryfall_id in ids_to_fetch
        if scryfall_id not in cards_by_scryfall_id
    ]

    if missing_ids:
        raise HTTPException(
            status_code=422,
            detail=f"Scryfall could not find {len(missing_ids)} card IDs in the export. Check the Scryfall ID column and re-export the file.",
        )

    scryfall_by_oracle_id: dict[str, dict] = {}
    for scryfall_card in scryfall_cards:
        identity = oracle_identity(scryfall_card)
        if identity is None:
            raise HTTPException(
                status_code=422,
                detail=f"{scryfall_card['name']} has no Oracle ID and cannot be imported.",
            )
        scryfall_by_oracle_id[identity["oracle_id"]] = identity

    oracle_ids = list(scryfall_by_oracle_id)
    cards_by_oracle_id = {
        card.oracle_id: card
        for card in session.exec(
            select(Card).where(Card.oracle_id.in_(oracle_ids))
        ).all()
    }

    for oracle_id, scryfall_card in scryfall_by_oracle_id.items():
        if oracle_id not in cards_by_oracle_id:
            card = Card(
                oracle_id=oracle_id,
                name=scryfall_card["name"],
                mana_cost=scryfall_card.get("mana_cost"),
                type_line=scryfall_card.get("type_line"),
                oracle_text=scryfall_card.get("oracle_text"),
                filter_data=card_filter_data(scryfall_card),
            )
            session.add(card)
            session.flush()
            cards_by_oracle_id[oracle_id] = card

    new_printings = []

    for scryfall_id, scryfall_card in cards_by_scryfall_id.items():
        identity = oracle_identity(scryfall_card)
        card = cards_by_oracle_id[identity["oracle_id"]]
        if card.id is None:
            raise HTTPException(
                status_code=500,
                detail="Could not create card identity.",
            )

        if card.filter_data is None:
            card.filter_data = card_filter_data(identity)

        printing = printings_by_scryfall_id.get(scryfall_id)
        if printing is None:
            image_uris = scryfall_card.get("image_uris") or {}
            if not image_uris:
                faces = scryfall_card.get("card_faces", [])
                if faces:
                    image_uris = faces[0].get("image_uris") or {}

            printing = Printing(
                card_id=card.id,
                scryfall_id=scryfall_id,
                set_code=scryfall_card["set"],
                collector_number=scryfall_card["collector_number"],
                rarity=scryfall_card.get("rarity"),
                image_uri=image_uris.get("normal"),
                small_image_uri=image_uris.get("small"),
                art_crop_uri=image_uris.get("art_crop"),
                set_name=scryfall_card.get("set_name"),
                released_at=scryfall_card.get("released_at"),
                finish_options=",".join(scryfall_card.get("finishes") or []),
                language=scryfall_card.get("lang"),
                filter_data=printing_filter_data(scryfall_card),
            )
            new_printings.append(printing)

        printing.filter_data = printing_filter_data(scryfall_card)
        for field, value in euro_prices_from_scryfall(scryfall_card).items():
            setattr(printing, field, value)
        session.add(printing)

    session.flush()
    for printing in new_printings:
        printings_by_scryfall_id[printing.scryfall_id] = printing

    new_copies = []
    for import_printing in request.printings:
        printing = printings_by_scryfall_id[import_printing.scryfall_id]
        if printing.id is None:
            raise HTTPException(
                status_code=500, detail="Could not create card printing."
            )

        for copy_data in import_printing.copies:
            validate_location_id(session, copy_data.location_id)
            copy_values = copy_data.model_dump(exclude={"quantity"})
            if copy_values["purchase_price"] is None:
                copy_values["purchase_price"] = current_euro_price(
                    printing, copy_data.finish
                )
            new_copies.extend(
                OwnedCopy(printing_id=printing.id, **copy_values)
                for _ in range(copy_data.quantity)
            )

    session.add_all(new_copies)
    session.flush()
    versions = decks.follow_copies(session, [(copy, None) for copy in new_copies])
    activity.record(
        session,
        "import",
        activity.summarize(
            session,
            [copy.printing_id for copy in new_copies],
            "Imported" if request.source == "manabox" else "Added",
            " from ManaBox" if request.source == "manabox" else " from a list",
        )
        + decks.versions_text(versions),
        created=new_copies,
        entry_printings=versions,
    )
    session.commit()

    return {
        "message": (
            "ManaBox collection imported."
            if request.source == "manabox"
            else f"Added {len(new_copies):,} {'copy' if len(new_copies) == 1 else 'copies'} from the list."
        ),
        "printings": len(scryfall_ids),
        "copies": len(new_copies),
    }
