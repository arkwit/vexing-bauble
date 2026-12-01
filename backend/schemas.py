from datetime import date, datetime
from decimal import Decimal
import re
from typing import Any, Literal

from pydantic import field_validator, model_validator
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
    # Where the copies come from, for the History entry: a ManaBox export or
    # a pasted list (AP 7.1).
    source: Literal["manabox", "list"] = "manabox"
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
    # Marked by you for the trade list (AP 6.3).
    for_trade: bool = False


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
    for_trade: bool | None = None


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
    # The main category (marked, else the first) picks the entry: the card's
    # entry in this printing and main category gets the copies and the
    # categories it lacks, else a new entry gets these. An empty list: the
    # uncategorized entry; None: the printing's entry, uncategorized first.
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
    # For statistics and format checks (AP 3.3), from the card catalog.
    cmc: float | None = None
    color_identity: list[str] = Field(default_factory=list)
    # Colors a land (or rock) makes, e.g. ["B", "G"].
    produced_mana: list[str] = Field(default_factory=list)
    # Format → "legal", "not_legal", "banned" or "restricted".
    legalities: dict[str, str] = Field(default_factory=dict)
    oracle_text: str | None = None
    # One copy in euros: the preferred printing (nonfoil, else foil, else
    # etched), without one the card's cheapest printing; None if unknown.
    price_eur: float | None = None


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


class CategoryBatch(SQLModel):
    # E.g. a template; those the deck has (whatever the case) are left out.
    categories: list[DeckCategoryCreate] = Field(min_length=1, max_length=50)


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


class DeckImportCategory(SQLModel):
    name: str = Field(min_length=1, max_length=80)
    counts_in_deck: bool = True
    counts_in_price: bool = True


class DeckImportEntry(SQLModel):
    card_id: int
    printing_id: int | None = None
    quantity: int = Field(ge=1, le=999)
    # Category names, the primary one first.
    categories: list[str] = Field(default_factory=list)
    # The list named no printing (printing_id is one found for it): the
    # deck's entry of the card in another printing takes the copies too.
    match_any_printing: bool = False


class DeckImport(SQLModel):
    # True: the list replaces the deck's list (categories included);
    # False: it is added to it.
    replace: bool = False
    # Flags for categories the deck does not have yet; any other new category
    # gets the defaults for its name (decks.BOARDS count towards neither).
    categories: list[DeckImportCategory] = Field(default_factory=list)
    entries: list[DeckImportEntry] = Field(min_length=1, max_length=2000)


class DeckImportResult(SQLModel):
    message: str
    deck: DeckRead


class DeckListCopies(SQLModel):
    """Copies of a printing bought with a deck, e.g. a precon (AP 7.2)."""

    printing_id: int
    condition: str = Field(min_length=1, max_length=40)
    finish: str = Field(min_length=1, max_length=40)
    language: str = Field(min_length=1, max_length=40)
    # Today's market price if left out, as with every import.
    purchase_price: Decimal | None = None
    purchase_date: date | None = None
    quantity: int = Field(default=1, ge=1, le=999)


class DeckFromList(SQLModel):
    """A new deck from a pasted list, with the copies bought for it (AP 7.2)."""

    name: str = Field(min_length=1, max_length=80)
    format: str | None = Field(default=None, max_length=40)
    # Where the copies go when the deck is taken apart; a storage location.
    home_location_id: int | None = None
    categories: list[DeckImportCategory] = Field(default_factory=list)
    entries: list[DeckImportEntry] = Field(min_length=1, max_length=2000)
    copies: list[DeckListCopies] = Field(default_factory=list, max_length=2000)


class DeckNeed(SQLModel):
    """Copies of a card a deck's list asks for, in the categories building
    gathers (those that count towards the deck or its price)."""

    deck_id: int
    card_id: int
    quantity: int
    # For overviews of cards you may not own.
    card_name: str
    # A basic land: never missing, never a conflict (ROADMAP, Leitprinzip 6).
    basic: bool = False


class TakeApartCopy(SQLModel):
    copy_id: int
    # A storage location (usually the copy's home), or None: unassigned.
    location_id: int | None = None


class DeckTakeApart(SQLModel):
    copies: list[TakeApartCopy] = Field(min_length=1, max_length=2000)
    # Only what the list no longer needs ("Tidy up"); for the History's words.
    tidy: bool = False


class DeckBuild(SQLModel):
    # Copies to put into the deck, from storage, unassigned or other decks.
    copy_ids: list[int] = Field(default_factory=list, max_length=2000)
    # Copies in the deck that leave for them (e.g. proxies a real card
    # replaces): they go home, or become unassigned.
    swap_out: list[int] = Field(default_factory=list, max_length=500)


# --- Finding cards by name (card_names.py) ------------------------------------


class CardNameQuery(SQLModel):
    name: str = Field(min_length=1, max_length=200)
    set_code: str | None = Field(default=None, max_length=10)
    collector_number: str | None = Field(default=None, max_length=20)


class CardResolveRequest(SQLModel):
    lines: list[CardNameQuery] = Field(min_length=1, max_length=2000)
    # Strict: only the printing a line names, by set and number or by a set
    # holding the card once; nothing is guessed (adding copies, AP 7.1).
    strict: bool = False


class ResolvedPrinting(SQLModel):
    id: int
    scryfall_id: str
    set_code: str
    collector_number: str
    image_uri: str | None = None
    small_image_uri: str | None = None
    set_name: str | None = None
    # Scryfall's finishes: "nonfoil", "foil", "etched".
    finishes: list[str] = Field(default_factory=list)
    eur_price: Decimal | None = None
    eur_foil_price: Decimal | None = None
    eur_etched_price: Decimal | None = None


class ResolvedCard(SQLModel):
    id: int
    oracle_id: str
    name: str
    type_line: str | None = None
    mana_cost: str | None = None


class CardMatch(SQLModel):
    # None: no card of that name in the catalog.
    card: ResolvedCard | None = None
    printing: ResolvedPrinting | None = None
    # Where the printing comes from: "listed" (as the line names it), "owned"
    # (the printing you have most copies of) or "latest".
    printing_source: Literal["listed", "owned", "latest"] | None = None
    # The line names a printing the catalog lacks; another one stands in
    # (none when strict).
    listed_printing_missing: bool = False
    # Strict only: the line names a set that holds the card more than once,
    # and no collector number.
    listed_printing_ambiguous: bool = False


class ProxyCardsRequest(SQLModel):
    printing_ids: list[int] = Field(min_length=1, max_length=2000)


class ProxyFace(SQLModel):
    name: str
    # Scryfall's png size, some 300 dpi at the card's real size.
    image_uri: str
    # Scryfall's normal size, for showing on screen.
    preview_uri: str


class ProxyCard(SQLModel):
    printing_id: int
    card_id: int
    oracle_id: str
    card_name: str
    set_code: str
    set_name: str | None = None
    collector_number: str
    # One per face to print: two for a double-faced card, none without an
    # image.
    faces: list[ProxyFace]


class ProxyCopy(SQLModel):
    printing_id: int
    quantity: int = Field(ge=1, le=99)


class ProxyCopies(SQLModel):
    items: list[ProxyCopy] = Field(min_length=1, max_length=2000)

class ProxyCardRef(SQLModel):
    # A card by one of its ids: the app's, or Scryfall's Oracle id (search).
    card_id: int | None = None
    oracle_id: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def one_id(self):
        if (self.card_id is None) == (self.oracle_id is None):
            raise ValueError("Give a card by card_id or by oracle_id.")
        return self


class ProxyPrintingsRequest(SQLModel):
    cards: list[ProxyCardRef] = Field(min_length=1, max_length=2000)

class CollectionValueRead(SQLModel):
    day: date
    value: float
    copies: int
    unpriced: int


class PricePoint(SQLModel):
    day: date
    eur: float | None = None
    eur_foil: float | None = None
    eur_etched: float | None = None


class PriceMover(SQLModel):
    printing_id: int
    card_name: str
    set_code: str
    collector_number: str
    image_uri: str | None = None
    finish: str
    # Your copies of the printing in this finish.
    copies: int
    price_then: float
    price_now: float
    # (price_now - price_then) × copies.
    total_change: float
    percent: float | None = None


class PriceMovers(SQLModel):
    # The latest day with prices, and the day compared with (None: no
    # earlier day yet).
    day: date | None = None
    since: date | None = None
    gainers: list[PriceMover] = Field(default_factory=list)
    losers: list[PriceMover] = Field(default_factory=list)

class PriceAlertCreate(SQLModel):
    printing_id: int
    finish: Literal["Nonfoil", "Foil", "Etched"]
    kind: Literal["above", "below", "change"]
    # Euros for above and below, percent for change.
    threshold: Decimal = Field(gt=0, le=1_000_000, decimal_places=2)


class PriceAlertRead(SQLModel):
    id: int
    printing_id: int
    card_name: str
    set_code: str
    collector_number: str
    image_uri: str | None = None
    finish: str
    kind: str
    threshold: float
    reference_price: float | None = None
    # The printing's price in the finish now.
    current_price: float | None = None
    created_at: datetime
    triggered_day: date | None = None
    triggered_price: float | None = None