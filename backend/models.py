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
    # "storage" for now; decks and lent cards follow (AP 2.2, 2.4).
    kind: str = "storage"
    # For storage: binder, box, deck_box or other (schemas.StorageType).
    storage_type: str | None = None


class OwnedCopy(SQLModel, table=True):
    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)

    printing_id: int = Field(foreign_key="printing.id")
    location_id: int | None = Field(default=None, foreign_key="location.id", index=True)

    condition: str
    finish: str
    language: str = "English"

    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    notes: str | None = None


class ActivityLog(SQLModel, table=True):
    """One change to copies or locations, with what undoing it needs (activity.py)."""

    __table_args__ = {"sqlite_autoincrement": True}

    id: int | None = Field(default=None, primary_key=True)
    created_at: datetime
    action: str
    summary: str
    payload: dict[str, Any] = Field(sa_type=JSON)
    undone_at: datetime | None = None
