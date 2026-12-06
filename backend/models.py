from sqlalchemy import JSON
from sqlmodel import SQLModel, Field
from datetime import date, datetime
from decimal import Decimal
from typing import Any


class Card(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)

    oracle_id: str = Field(unique=True, index=True)
    name: str = Field(index=True)
    mana_cost: str | None = None
    type_line: str | None = None
    oracle_text: str | None = None
    latest_scryfall_id: str | None = None
    latest_set_code: str | None = None
    latest_set_name: str | None = None
    latest_collector_number: str | None = None
    latest_rarity: str | None = None
    latest_released_at: str | None = None
    latest_finishes: str | None = None
    filter_data: dict[str, Any] | None = Field(default=None, sa_type=JSON)


class Printing(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)

    card_id: int = Field(foreign_key="card.id")

    scryfall_id: str = Field(unique=True, index=True)
    set_code: str
    collector_number: str
    rarity: str | None = None
    image_uri: str | None = None
    small_image_uri: str | None = None
    art_crop_uri: str | None = None
    set_name: str | None = None
    released_at: str | None = None
    finish_options: str | None = None
    language: str | None = None
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None
    filter_data: dict[str, Any] | None = Field(default=None, sa_type=JSON)
    # Hash of the printing's line in Scryfall's file at the last catalog sync,
    # which skips the line while it stays the same (scryfall_catalog.py).
    catalog_line_hash: bytes | None = None


class ScryfallCatalogState(SQLModel, table=True):
    id: int = Field(default=1, primary_key=True)
    bulk_updated_at: str
    price_data_version: int = 0
    filter_data_version: int = 0


class Location(SQLModel, table=True):
    # Ids are never reused, so the activity log can restore deleted rows
    # under their old id.
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(index=True, unique=True, max_length=80)
    color: str = "#5b9465"
    cover_printing_id: int | None = Field(
        default=None, foreign_key="printing.id"
    )
    # "storage", "deck" or "lent". See locations.py.
    kind: str = "storage"
    # For storage: binder, box, deck_box or other (schemas.StorageType).
    storage_type: str | None = None
    # For decks: the format, e.g. "commander".
    format: str | None = None
    notes: str | None = None
    # For lent cards: to whom, since when.
    borrower: str | None = Field(default=None, max_length=80)
    lent_at: date | None = None


class OwnedCopy(SQLModel, table=True):
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)

    printing_id: int = Field(foreign_key="printing.id", index=True)
    location_id: int | None = Field(default=None, foreign_key="location.id", index=True)

    condition: str
    finish: str
    language: str = "English"

    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    notes: str | None = None

    # While in a deck: the storage location it came from (locations.py).
    home_location_id: int | None = Field(
        default=None, foreign_key="location.id", index=True
    )
    # Marked by you for the trade list (AP 6.3).
    for_trade: bool = False


class ActivityLog(SQLModel, table=True):
    """One change to copies or locations, with what undoing it needs (activity.py)."""

    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    created_at: datetime
    action: str
    summary: str
    payload: dict[str, Any] = Field(sa_type=JSON)
    undone_at: datetime | None = None


class DeckEntry(SQLModel, table=True):
    """A card the deck list asks for, owned or not (AP 2.2)."""

    __tablename__ = "deck_entry"
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    deck_id: int = Field(foreign_key="location.id", index=True)
    card_id: int = Field(foreign_key="card.id")
    # The preferred printing: its image, and the first choice when building.
    printing_id: int | None = Field(default=None, foreign_key="printing.id")
    quantity: int


class DeckCategory(SQLModel, table=True):
    """A category like Archidekt's; Sideboard and Maybeboard count in neither."""

    __tablename__ = "deck_category"
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    deck_id: int = Field(foreign_key="location.id", index=True)
    name: str = Field(max_length=80)
    position: int
    counts_in_deck: bool = True
    counts_in_price: bool = True


class PriceSnapshot(SQLModel, table=True):
    """A printing's prices on a day of the catalog, for printings you own
    (AP 6.1, price_history.py)."""

    __tablename__ = "price_snapshot"

    printing_id: int = Field(foreign_key="printing.id", primary_key=True)
    day: date = Field(primary_key=True, index=True)
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None


class CollectionValue(SQLModel, table=True):
    """The collection's value on a day of the catalog (AP 6.1)."""

    __tablename__ = "collection_value"

    day: date = Field(primary_key=True)
    value: Decimal
    copies: int
    # Copies without a price on that day, left out of the value.
    unpriced: int


class PriceAlert(SQLModel, table=True):
    """A threshold for a printing's price in a finish (AP 6.2,
    price_alerts.py); it fires with the catalog update that meets it."""

    __tablename__ = "price_alert"
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    printing_id: int = Field(foreign_key="printing.id", index=True)
    # "Nonfoil", "Foil" or "Etched".
    finish: str
    # "above", "below" (threshold in euros) or "change" (in percent, from
    # reference_price).
    kind: str
    threshold: Decimal
    reference_price: Decimal | None = None
    created_at: datetime
    # The day of the prices that met it, and the price.
    triggered_day: date | None = None
    triggered_price: Decimal | None = None


class DeckEntryCategory(SQLModel, table=True):
    """An entry's categories; at most one of them is its primary one."""

    __tablename__ = "deck_entry_category"

    entry_id: int = Field(foreign_key="deck_entry.id", primary_key=True)
    category_id: int = Field(
        foreign_key="deck_category.id", primary_key=True, index=True
    )
    is_primary: bool = False
