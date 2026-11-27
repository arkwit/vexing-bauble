from datetime import date
from decimal import Decimal
import re
from typing import Any, Literal

from pydantic import field_validator
from sqlmodel import SQLModel, Field


StorageType = Literal["binder", "box", "deck_box", "other"]


LocationKind = Literal["storage", "deck", "lent"]


class LocationCreate(SQLModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = Field(default="#5b9465", min_length=7, max_length=7)
    cover_printing_id: int | None = None
    kind: LocationKind = "storage"
    # Storage locations only; decks have none.
    storage_type: StorageType = "binder"
    # Decks only, e.g. "commander".
    format: str | None = Field(default=None, max_length=40)
    notes: str | None = Field(default=None, max_length=2000)
    # Lent cards only.
    borrower: str | None = Field(default=None, max_length=80)
    lent_at: date | None = None

    @field_validator("color")
    @classmethod
    def validate_color(cls, value: str) -> str:
        if re.fullmatch(r"#[0-9A-Fa-f]{6}", value) is None:
            raise ValueError("Color must be a six-digit hexadecimal value.")
        return value.lower()


class LoanCreate(SQLModel):
    borrower: str = Field(min_length=1, max_length=80)
    # Today if left out.
    lent_at: date | None = None
    copy_ids: list[int] = Field(min_length=1)


class DeckConversion(SQLModel):
    format: str | None = Field(default=None, max_length=40)
    # Where its copies go when the deck is taken apart; None: no location.
    home_location_id: int | None = None


class LocationUpdate(LocationCreate):
    # None keeps the kind; changing it is not supported (yet).
    kind: LocationKind | None = None


class LocationRead(SQLModel):
    id: int
    name: str
    color: str
    kind: str
    storage_type: str | None = None
    format: str | None = None
    notes: str | None = None
    borrower: str | None = None
    lent_at: date | None = None
    cover_printing_id: int | None = None
    cover_image_uri: str | None = None
    cover_card_name: str | None = None
    cover_set_code: str | None = None
    cover_collector_number: str | None = None


class CardCreate(SQLModel):
    oracle_id: str
    name: str
    mana_cost: str | None = None
    type_line: str | None = None
    oracle_text: str | None = None


class CardRead(SQLModel):
    id: int
    oracle_id: str
    name: str
    mana_cost: str | None = None
    type_line: str | None = None
    oracle_text: str | None = None


class PrintingCreate(SQLModel):
    card_id: int
    scryfall_id: str
    set_code: str
    collector_number: str
    rarity: str | None = None
    image_uri: str | None = None
    art_crop_uri: str | None = None
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None


class PrintingRead(SQLModel):
    id: int
    card_id: int
    scryfall_id: str
    set_code: str
    collector_number: str
    rarity: str | None = None
    image_uri: str | None = None
    art_crop_uri: str | None = None
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None


class OwnedCopyDetails(SQLModel):
    condition: str
    finish: str
    language: str = "English"
    location_id: int | None = None
    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    notes: str | None = None


class OwnedCopyCreate(OwnedCopyDetails):
    printing_id: int


class ManaBoxCopyImport(OwnedCopyDetails):
    quantity: int = Field(default=1, ge=1)


class ManaBoxPrintingImport(SQLModel):
    scryfall_id: str
    copies: list[ManaBoxCopyImport] = Field(min_length=1)


class CollectionFingerprint(SQLModel):
    copies: int
    max_copy_id: int | None = None


class ManaBoxImportRequest(SQLModel):
    printings: list[ManaBoxPrintingImport] = Field(min_length=1)
    # The collection the import was planned against. If copies were added or
    # deleted since, the plan is stale and the import is refused.
    expected_collection: CollectionFingerprint | None = None


class OwnedCopyRead(SQLModel):
    id: int
    printing_id: int
    location_id: int | None = None
    condition: str
    finish: str
    language: str
    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    notes: str | None = None
    # While in a deck: the storage location it goes back to.
    home_location_id: int | None = None


class OwnedCopyUpdate(SQLModel):
    condition: str
    finish: str
    language: str
    location_id: int | None = None
    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    notes: str | None = None


class BulkCopyUpdate(SQLModel):
    copy_ids: list[int] = Field(min_length=1)
    location_id: int | None = None
    condition: str | None = None
    finish: str | None = None
    language: str | None = None


class BulkCopyDelete(SQLModel):
    copy_ids: list[int] = Field(min_length=1)
    # Why, for the activity log, e.g. "no longer in the ManaBox export".
    reason: str | None = Field(default=None, max_length=120)


class PrintingCollectionRead(SQLModel):
    id: int
    scryfall_id: str
    set_code: str
    collector_number: str
    set_name: str | None = None
    rarity: str | None = None
    image_uri: str | None = None
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None
    filter_data: dict[str, Any] | None = None

    copies: list[OwnedCopyRead] = Field(default_factory=list)


class CardCollectionRead(SQLModel):
    id: int
    oracle_id: str
    name: str
    mana_cost: str | None = None
    type_line: str | None = None
    oracle_text: str | None = None
    filter_data: dict[str, Any] | None = None

    printings: list[PrintingCollectionRead] = Field(default_factory=list)


class ActivityRead(SQLModel):
    id: int
    created_at: str
    action: str
    summary: str
    copy_count: int
    undone_at: str | None = None
    undo_effect: str
    # Why it cannot be undone right now; None if it can (or was undone).
    blocked_by: str | None = None


# --- Decks (decks.py) ---------------------------------------------------------


class EntryCategory(SQLModel):
    category_id: int
    is_primary: bool = False


class DeckEntryCreate(SQLModel):
    # The card, by any of these; a printing also sets the preferred printing.
    card_id: int | None = None
    oracle_id: str | None = None
    scryfall_id: str | None = None
    printing_id: int | None = None
    quantity: int = Field(default=1, ge=1, le=999)
    # Replaces the entry's categories; None leaves them as they are.
    categories: list[EntryCategory] | None = None


class DeckEntryUpdate(SQLModel):
    quantity: int | None = Field(default=None, ge=1, le=999)
    printing_id: int | None = None
    categories: list[EntryCategory] | None = None


class DeckEntryRead(SQLModel):
    id: int
    card_id: int
    oracle_id: str
    card_name: str
    mana_cost: str | None = None
    type_line: str | None = None
    printing_id: int | None = None
    scryfall_id: str | None = None
    set_code: str | None = None
    collector_number: str | None = None
    image_uri: str | None = None
    quantity: int
    # The primary category first.
    categories: list[EntryCategory] = Field(default_factory=list)


class DeckCategoryCreate(SQLModel):
    name: str = Field(min_length=1, max_length=80)
    counts_in_deck: bool = True
    counts_in_price: bool = True


class DeckCategoryUpdate(SQLModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    counts_in_deck: bool | None = None
    counts_in_price: bool | None = None


class DeckCategoryRead(SQLModel):
    id: int
    name: str
    position: int
    counts_in_deck: bool
    counts_in_price: bool


class CategoryOrder(SQLModel):
    category_ids: list[int]


class DeckRead(SQLModel):
    id: int
    name: str
    color: str
    format: str | None = None
    notes: str | None = None
    categories: list[DeckCategoryRead] = Field(default_factory=list)
    entries: list[DeckEntryRead] = Field(default_factory=list)
    # The copies physically in the deck.
    copy_ids: list[int] = Field(default_factory=list)
