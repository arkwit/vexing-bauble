"use client";

import { APP_LOCALE, compareText } from "./locale";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  createLocation,
  createOwnedCopy,
  deleteLocation,
  deleteManyOwnedCopies,
  deleteOwnedCopy,
  getCardCatalogStatus,
  getCollectionState,
  getCollectionVersion,
  getDeckNeeds,
  importScryfallPrinting,
  searchCardCatalog,
  startCardCatalogSync,
  updateLocation,
  updateManyOwnedCopies,
  updateOwnedCopy,
  type Location,
  type BulkCopyUpdateInput,
  type CardCatalogStatus,
  type DeckNeed,
  type OwnedCopyInput,
} from "./actions";
import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import { CardImage, CardPlaceholder } from "./components/card-image";
import {
  CatalogStatusNotice,
  useCardPrintings,
  useCatalogSearch,
} from "./components/catalog-search";
import Modal from "./components/modal";
import DeckListDialog from "./deck-list-dialog";
import {
  COLOR_FILTERS,
  FILTER_FIELD_GROUPS,
  FILTER_FIELDS,
  FORMAT_OPTIONS,
  LEGALITY_OPTIONS,
  NO_DEFAULT_FORMAT,
  formatFilterOption,
  getFilterField,
  getFilterFieldValue,
  getCardTypeSuggestions,
  isFilterRuleComplete,
  matchesColorSelection,
  matchesFilterGroups,
  type ColorMatchMode,
  type FilterGroup,
  type FilterGroupOperator,
  type FilterOperator,
  type FilterRule,
} from "./card-filters";
import { parseScryfallSearch } from "./scryfall-search";
import LocationIcon, {
  STORAGE_TYPES,
  locationTypeLabel,
  type StorageType,
} from "./components/location-icon";
import LendDialog from "./lend-dialog";
import LoanBanner from "./loan-banner";
import { describeLoan, formatLoanDate, lendNotice } from "./loans";
import LocationOptions from "./components/location-options";
import ConvertToDeck from "./convert-to-deck";
import DeckConflictsView from "./deck-conflicts-view";
import PrintView from "./print-view";
import TradeView from "./trade-view";
import { copiesToMark } from "./trade-list";
import { getCurrentEuroPrice } from "./pricing";
import PriceAlertsEditor from "./price-alerts-editor";
import { PriceAlertsBanner, PriceAlertsOverview } from "./price-alerts-view";
import PriceHistoryView from "./price-history-view";
import PrintingPriceCurve from "./printing-price-curve";
import { selectionPrintItems } from "./print-jobs";
import { sendToPrint } from "./print-list";
import DeckListView from "./deck-list-view";
import { deckStatuses, type DeckStatus } from "./deck-status";
import ExportDialog from "./export-dialog";
import HistoryView from "./history-view";
import ManaBoxImportDialog from "./manabox-import-dialog";
import ListImportDialog from "./list-import-dialog";
import {
  applyCopyChanges,
  loadUnlessOvertaken,
  type CopyChanges,
} from "./collection-updates";

type CollectionManagerProps = {
  initialCollection: Card[];
  /** The data version initialCollection and initialLocations show at least
   * (getCollectionState). */
  initialCollectionVersion: string;
  initialLocations: Location[];
  initialLocationView: string;
};

type CopyDraft = {
  location_id: string;
  condition: string;
  finish: string;
  language: string;
  purchase_price: string;
  purchase_date: string;
  notes: string;
};

type CopyDefaults = Pick<CopyDraft, "condition" | "finish" | "language"> & {
  format: string;
};
type StoredCopyDefaults = Omit<CopyDefaults, "format"> & {
  format?: string;
};
type SortDirection = "asc" | "desc";
type LocationDraft = {
  name: string;
  color: string;
  kind: "storage" | "deck" | "lent";
  storage_type: StorageType;
  format: string;
  borrower: string;
  lent_at: string;
  cover_printing_id: number | null;
  cover_image_uri: string | null;
  cover_card_name: string | null;
  cover_set_code: string | null;
  cover_collector_number: string | null;
};
type PrintingValuation = {
  currentValue: number | null;
  absoluteChange: number | null;
  relativeChange: number | null;
};

type CollectionEntry = {
  card: Card;
  printing: Printing;
};

type PortfolioSegment = {
  key: string;
  label: string;
  color: string;
  copies: number;
  value: number;
  absoluteChange: number | null;
  relativeChange: number | null;
  unpricedCopies: number;
  percentage: number;
};

type PortfolioTotals = {
  copies: number;
  value: number;
  absoluteChange: number;
  purchaseTotal: number;
  comparableCopies: number;
  unpricedCopies: number;
};

const defaultLocationColor = "#5b9465";
const emptyLocationDraft: LocationDraft = {
  name: "",
  color: defaultLocationColor,
  kind: "storage",
  storage_type: "binder",
  format: "",
  borrower: "",
  lent_at: "",
  cover_printing_id: null,
  cover_image_uri: null,
  cover_card_name: null,
  cover_set_code: null,
  cover_collector_number: null,
};

function filterCollectionByLocation(collection: Card[], locationView: string) {
  if (locationView === "all") {
    return collection;
  }

  const locationId =
    locationView === "unassigned"
      ? null
      : Number(locationView.slice("location:".length));
  if (locationView !== "unassigned" && !Number.isInteger(locationId)) {
    return [];
  }

  return collection.flatMap((card) => {
    const printings = card.printings.flatMap((printing) => {
      const copies = printing.copies.filter(
        (copy) => (copy.location_id ?? null) === locationId
      );
      return copies.length > 0 ? [{ ...printing, copies }] : [];
    });
    return printings.length > 0 ? [{ ...card, printings }] : [];
  });
}

const conditions = [
  "Near Mint",
  "Lightly Played",
  "Moderately Played",
  "Heavily Played",
  "Damaged",
];
const finishes = ["Nonfoil", "Foil", "Etched", "Paper/Proxy"];
const copyDefaultsStorageKey = "vexing-bauble:copy-defaults";
// A notice for the page a change navigates to (see navigateWithNotice).
const pendingNoticeKey = "vexing-bauble:pending-notice";

/** The notice left for this page, removed from storage. In effects only: the
 * server cannot see it, so reading it while rendering breaks hydration. */
function takePendingNotice() {
  try {
    const message = window.sessionStorage.getItem(pendingNoticeKey) ?? "";
    window.sessionStorage.removeItem(pendingNoticeKey);
    return message;
  } catch {
    // Storage blocked: navigateWithNotice showed the notice itself.
    return "";
  }
}
const standardCopyDefaults: CopyDefaults = {
  condition: "Near Mint",
  finish: "Nonfoil",
  language: "English",
  format: NO_DEFAULT_FORMAT,
};
const emptyDraft: CopyDraft = {
  condition: standardCopyDefaults.condition,
  finish: standardCopyDefaults.finish,
  language: standardCopyDefaults.language,
  location_id: "",
  purchase_price: "",
  purchase_date: "",
  notes: "",
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function getScryfallImage(card: ScryfallCard) {
  return (
    card.image_uris?.normal ??
    card.card_faces?.find((face) => face.image_uris?.normal)?.image_uris
      ?.normal
  );
}

function getScryfallThumbnail(card: ScryfallCard) {
  return (
    card.image_uris?.small ??
    card.card_faces?.find((face) => face.image_uris?.small)?.image_uris
      ?.small ??
    getScryfallImage(card)
  );
}

function getSuggestedFinish(card: Pick<ScryfallCard, "finishes">) {
  if (card.finishes?.includes("nonfoil")) {
    return "Nonfoil";
  }
  if (card.finishes?.includes("foil")) {
    return "Foil";
  }
  if (card.finishes?.includes("etched")) {
    return "Etched";
  }
  return "Nonfoil";
}

function getDefaultFinish(
  card: Pick<ScryfallCard, "finishes">,
  defaultFinish: string
) {
  if (defaultFinish === "Paper/Proxy" || !card.finishes?.length) {
    return defaultFinish;
  }

  const scryfallFinish = {
    Nonfoil: "nonfoil",
    Foil: "foil",
    Etched: "etched",
  }[defaultFinish];

  return scryfallFinish && card.finishes.includes(scryfallFinish)
    ? defaultFinish
    : getSuggestedFinish(card);
}

function getScryfallCurrentEuroPrice(card: ScryfallCard, finish: string) {
  return getCurrentEuroPrice(finish, card.prices);
}

function getPrintingValuation(printing: Printing): PrintingValuation {
  const pricedCopies = printing.copies.flatMap((copy) => {
    const currentPrice = getCurrentEuroPrice(copy.finish, {
      eur: printing.eur_price,
      eur_foil: printing.eur_foil_price,
      eur_etched: printing.eur_etched_price,
    });
    if (currentPrice === null) {
      return [];
    }

    const recordedPurchasePrice =
      copy.purchase_price === null ? 0 : Number(copy.purchase_price);
    return [
      {
        currentPrice,
        purchasePrice: Number.isFinite(recordedPurchasePrice)
          ? recordedPurchasePrice
          : 0,
        hasPurchasePrice: copy.purchase_price !== null,
      },
    ];
  });

  if (pricedCopies.length === 0) {
    return {
      currentValue: null,
      absoluteChange: null,
      relativeChange: null,
    };
  }

  const currentTotal = pricedCopies.reduce(
    (total, copy) => total + copy.currentPrice,
    0
  );
  const purchaseTotal = pricedCopies.reduce(
    (total, copy) => total + copy.purchasePrice,
    0
  );
  const recordedPurchaseTotal = pricedCopies.reduce(
    (total, copy) =>
      total + (copy.hasPurchasePrice ? copy.purchasePrice : 0),
    0
  );
  const changeTotal = currentTotal - purchaseTotal;

  return {
    currentValue: currentTotal / pricedCopies.length,
    absoluteChange: changeTotal / pricedCopies.length,
    relativeChange:
      recordedPurchaseTotal > 0
        ? (changeTotal / recordedPurchaseTotal) * 100
        : null,
  };
}

function getPortfolioValue(
  collection: Card[],
  locations: Location[]
): {
  total: number;
  totalCopies: number;
  absoluteChange: number | null;
  relativeChange: number | null;
  unpricedCopies: number;
  segments: PortfolioSegment[];
} {
  const createTotals = (): PortfolioTotals => ({
    copies: 0,
    value: 0,
    absoluteChange: 0,
    purchaseTotal: 0,
    comparableCopies: 0,
    unpricedCopies: 0,
  });
  const locationTotals = new Map<number, PortfolioTotals>();
  const locationSegments = locations.map((location) => {
    const totals = createTotals();
    locationTotals.set(location.id, totals);
    return {
      key: `location:${location.id}`,
      label: location.name,
      color: location.color,
      totals,
    };
  });
  const unassignedTotals = createTotals();
  let totalCopies = 0;
  let total = 0;
  let unpricedCopies = 0;

  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const segment =
          copy.location_id === null
            ? unassignedTotals
            : (locationTotals.get(copy.location_id) ?? unassignedTotals);
        const value = getCurrentEuroPrice(copy.finish, {
          eur: printing.eur_price,
          eur_foil: printing.eur_foil_price,
          eur_etched: printing.eur_etched_price,
        });

        totalCopies += 1;
        segment.copies += 1;
        if (value === null) {
          unpricedCopies += 1;
          segment.unpricedCopies += 1;
          continue;
        }

        total += value;
        segment.value += value;
        if (copy.purchase_price === null) {
          continue;
        }

        const purchasePrice = Number(copy.purchase_price);
        if (!Number.isFinite(purchasePrice)) {
          continue;
        }
        segment.absoluteChange += value - purchasePrice;
        segment.purchaseTotal += purchasePrice;
        segment.comparableCopies += 1;
      }
    }
  }

  const totals = [...locationTotals.values(), unassignedTotals];
  const comparableCopies = totals.reduce(
    (count, segment) => count + segment.comparableCopies,
    0
  );
  const absoluteChange =
    comparableCopies > 0
      ? totals.reduce((change, segment) => change + segment.absoluteChange, 0)
      : null;
  const purchaseTotal = totals.reduce(
    (value, segment) => value + segment.purchaseTotal,
    0
  );
  const segments = [
    ...locationSegments.map(({ key, label, color, totals: segmentTotals }) => ({
      key,
      label,
      color,
      ...segmentTotals,
    })),
    {
      key: "unassigned",
      label: "Unassigned",
      color: "#66736a",
      ...unassignedTotals,
    },
  ].map((segment) => ({
    key: segment.key,
    label: segment.label,
    color: segment.color,
    copies: segment.copies,
    value: segment.value,
    absoluteChange:
      segment.comparableCopies > 0 ? segment.absoluteChange : null,
    relativeChange:
      segment.purchaseTotal > 0
        ? (segment.absoluteChange / segment.purchaseTotal) * 100
        : null,
    unpricedCopies: segment.unpricedCopies,
    percentage: total > 0 ? (segment.value / total) * 100 : 0,
  }));

  return {
    total,
    totalCopies,
    absoluteChange,
    relativeChange:
      purchaseTotal > 0 && absoluteChange !== null
        ? (absoluteChange / purchaseTotal) * 100
        : null,
    unpricedCopies,
    segments,
  };
}

function getTodayLocalDate() {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${today.getFullYear()}-${month}-${day}`;
}

function createCopyDraft(
  defaults: CopyDefaults,
  finish = defaults.finish,
  locationId = ""
): CopyDraft {
  return {
    condition: defaults.condition,
    language: defaults.language,
    location_id: locationId,
    finish,
    purchase_price: "",
    purchase_date: getTodayLocalDate(),
    notes: "",
  };
}

function isCopyDefaults(value: unknown): value is StoredCopyDefaults {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const defaults = value as Record<string, unknown>;
  return (
    typeof defaults.condition === "string" &&
    conditions.includes(defaults.condition) &&
    typeof defaults.finish === "string" &&
    finishes.includes(defaults.finish) &&
    typeof defaults.language === "string" &&
    defaults.language.trim().length > 0 &&
    (defaults.format === undefined ||
      defaults.format === NO_DEFAULT_FORMAT ||
      FORMAT_OPTIONS.some((format) => format.value === defaults.format))
  );
}

function readCopyDefaults() {
  if (typeof window === "undefined") {
    return { defaults: standardCopyDefaults, error: "" };
  }

  try {
    const savedDefaults = window.localStorage.getItem(copyDefaultsStorageKey);
    if (savedDefaults === null) {
      return { defaults: standardCopyDefaults, error: "" };
    }

    const parsedDefaults: unknown = JSON.parse(savedDefaults);
    if (!isCopyDefaults(parsedDefaults)) {
      throw new Error("Saved copy defaults have an invalid format.");
    }

    return {
      defaults: {
        ...parsedDefaults,
        format: parsedDefaults.format ?? NO_DEFAULT_FORMAT,
      },
      error: "",
    };
  } catch (error) {
    return {
      defaults: standardCopyDefaults,
      error: `Could not load saved copy defaults. ${getErrorMessage(error)}`,
    };
  }
}

function toCopyInput(draft: CopyDraft): OwnedCopyInput {
  return {
    condition: draft.condition,
    finish: draft.finish,
    language: draft.language,
    location_id: draft.location_id ? Number(draft.location_id) : null,
    purchase_price: draft.purchase_price.trim() || null,
    purchase_date: draft.purchase_date || null,
    notes: draft.notes.trim() || null,
  };
}

function getCopyDraft(copy: OwnedCopy): CopyDraft {
  return {
    condition: copy.condition,
    finish: copy.finish,
    language: copy.language,
    location_id: copy.location_id?.toString() ?? "",
    purchase_price: copy.purchase_price?.toString() ?? "",
    purchase_date: copy.purchase_date ?? "",
    notes: copy.notes ?? "",
  };
}

function getLatestPurchaseDate(copies: OwnedCopy[]) {
  return copies.reduce<string | null>(
    (latest, copy) =>
      copy.purchase_date &&
      (!latest || copy.purchase_date > latest)
        ? copy.purchase_date
        : latest,
    null
  );
}

function getAveragePurchasePrice(copies: OwnedCopy[]) {
  const prices = copies
    .map((copy) =>
      copy.purchase_price === null ? null : Number(copy.purchase_price)
    )
    .filter((price): price is number => price !== null && Number.isFinite(price));

  if (prices.length === 0) {
    return null;
  }

  return prices.reduce((total, price) => total + price, 0) / prices.length;
}

function formatCurrency(value: string | number | null) {
  if (value === null || value === "") {
    return null;
  }

  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat(APP_LOCALE, {
        style: "currency",
        currency: "EUR",
      }).format(amount)
    : null;
}

function formatEuroAmount(value: number | null) {
  return value === null
    ? null
    : `${new Intl.NumberFormat(APP_LOCALE, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(value)} €`;
}

function formatPortfolioChange(
  absoluteChange: number | null,
  relativeChange: number | null
) {
  if (absoluteChange === null) {
    return "Purchase value not recorded";
  }

  const amount = formatEuroAmount(Math.abs(absoluteChange)) ?? "0.00 €";
  const sign = absoluteChange > 0 ? "+" : absoluteChange < 0 ? "-" : "";
  const percentage =
    relativeChange === null
      ? " (n/a)"
      : ` (${relativeChange > 0 ? "+" : ""}${relativeChange.toFixed(1)}%)`;

  return `${sign}${amount}${percentage}`;
}

function getPortfolioChangeClass(absoluteChange: number | null) {
  if (absoluteChange === null || absoluteChange === 0) {
    return "is-neutral";
  }
  return absoluteChange > 0 ? "is-positive" : "is-negative";
}

function formatPriceChange(value: number | null) {
  if (value === null) {
    return null;
  }
  const formatted = formatEuroAmount(Math.abs(value));
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return formatted ? `${sign}${formatted}` : null;
}

function formatPercentChange(value: number | null) {
  if (value === null) {
    return null;
  }
  const formatted = new Intl.NumberFormat(APP_LOCALE, {
    maximumFractionDigits: 1,
  }).format(value);
  return `${value > 0 ? "+" : ""}${formatted}%`;
}

function getForeignLanguages(copies: OwnedCopy[]) {
  return Array.from(
    new Set(
      copies
        .map((copy) => copy.language.trim())
        .filter(
          (language) =>
            language &&
            !["english", "en"].includes(language.toLowerCase())
        )
    )
  );
}

function getLanguageLabel(language: string) {
  const shortNames: Record<string, string> = {
    Arabic: "AR",
    German: "DE",
    Spanish: "ES",
    French: "FR",
    Italian: "IT",
    Japanese: "JP",
    Korean: "KO",
    Portuguese: "PT",
    Russian: "RU",
    "Simplified Chinese": "ZH",
    "Traditional Chinese": "ZH",
  };
  return shortNames[language] ?? language.slice(0, 2).toUpperCase();
}

function CopyFields({
  draft,
  onChange,
  locations,
}: {
  draft: CopyDraft;
  onChange: (draft: CopyDraft) => void;
  locations: Location[];
}) {
  function update<K extends keyof CopyDraft>(key: K, value: CopyDraft[K]) {
    onChange({ ...draft, [key]: value });
  }

  return (
    <>
      <div className="form-grid">
        <label className="field">
          <span>Condition</span>
          <select
            value={draft.condition}
            onChange={(event) => update("condition", event.target.value)}
          >
            {conditions.map((condition) => (
              <option key={condition}>{condition}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Finish</span>
          <select
            value={draft.finish}
            onChange={(event) => update("finish", event.target.value)}
          >
            {finishes.map((finish) => (
              <option key={finish}>{finish}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Language</span>
          <input
            type="text"
            value={draft.language}
            placeholder="English"
            onChange={(event) => update("language", event.target.value)}
          />
        </label>
        <label className="field">
          <span>Location</span>
          <select
            value={draft.location_id}
            onChange={(event) => update("location_id", event.target.value)}
          >
            <option value="">Unassigned</option>
            <LocationOptions locations={locations} />
          </select>
        </label>
        <label className="field">
          <span>Purchase price (EUR)</span>
          <div className="input-prefix">
            <span>€</span>
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={draft.purchase_price}
              onChange={(event) => update("purchase_price", event.target.value)}
            />
          </div>
        </label>
        <label className="field">
          <span>Purchase date</span>
          <input
            type="date"
            value={draft.purchase_date}
            onChange={(event) => update("purchase_date", event.target.value)}
          />
        </label>
      </div>
      <label className="field">
        <span>Notes</span>
        <textarea
          rows={2}
          placeholder="Anything worth remembering?"
          value={draft.notes}
          onChange={(event) => update("notes", event.target.value)}
        />
      </label>
    </>
  );
}

function LocationCoverPreview({ location }: { location: LocationDraft }) {
  const printingLabel = [
    location.cover_set_code?.toUpperCase(),
    location.cover_collector_number
      ? `#${location.cover_collector_number}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="location-cover-preview"
      style={{ borderColor: location.color }}
    >
      <div
        className="location-cover-art"
        style={{ backgroundColor: `${location.color}30` }}
      >
        {location.cover_image_uri ? (
          <Image
            src={location.cover_image_uri}
            alt=""
            width={600}
            height={220}
            unoptimized
          />
        ) : (
          <span>No cover artwork selected</span>
        )}
      </div>
      <div className="location-cover-caption">
        <strong>{location.cover_card_name ?? "Location cover"}</strong>
        <span>{printingLabel || "Choose a printing to set the cover"}</span>
      </div>
    </div>
  );
}

/** Tiles the grid draws at first and adds each time you scroll near its end. */
const TILE_PAGE = 120;

type CardTileProps = {
  card: Card;
  printing: Printing;
  selectionMode: boolean;
  isSelected: boolean;
  locationById: Map<number, Location>;
  onOpen: (entry: CollectionEntry) => void;
  onToggleSelection: (printingId: number) => void;
};

// One tile of the grid. Memoized: a change elsewhere on the page (a dialog,
// the busy state, one copy) draws only the tiles whose props changed, not
// all of them (PERFORMANCE.md, P5).
const CardTile = memo(function CardTile({
  card,
  printing,
  selectionMode,
  isSelected,
  locationById,
  onOpen,
  onToggleSelection,
}: CardTileProps) {
  const imageUrl = printing.image_uri;
  const quantity = printing.copies.length;
  const foreignLanguages = getForeignLanguages(printing.copies);
  const valuation = getPrintingValuation(printing);
  const absoluteChange = formatPriceChange(
    valuation.absoluteChange
  );
  const relativeChange = formatPercentChange(
    valuation.relativeChange
  );
  const rarityClass = `rarity-${printing.rarity?.toLowerCase() ?? "common"}`;
  const foil = printing.copies.some((copy) =>
    ["foil", "etched"].includes(copy.finish.toLowerCase())
  );

  return (
    <article className={`card-item${isSelected ? " selected" : ""}`}>
      <button
        className={`card-art-button${foil ? " foil-card" : ""}`}
        aria-label={
          selectionMode
            ? `${isSelected ? "Deselect" : "Select"} ${card.name}`
            : `View ${card.name} details`
        }
        aria-pressed={selectionMode ? isSelected : undefined}
        onClick={() =>
          selectionMode
            ? onToggleSelection(printing.id)
            : onOpen({ card, printing })
        }
      >
        <CardImage
          className="card-art"
          src={imageUrl}
          alt={card.name}
          fallback={
            <CardPlaceholder
              name={card.name}
              detail={card.type_line ?? "MAGIC CARD"}
            />
          }
        />
        {foil && (
          <span className="foil-sheen" aria-hidden="true" />
        )}
        <span className="quantity-badge">{quantity}</span>
        {(() => {
          const loans = [
            ...new Set(
              printing.copies
                .map((copy) =>
                  copy.location_id === null
                    ? undefined
                    : locationById.get(copy.location_id)
                )
                .filter((location) => location?.kind === "lent")
            ),
          ] as Location[];
          return loans.length > 0 ? (
            <span
              className="lent-badge"
              title={loans.map(describeLoan).join("; ")}
            >
              {loans.length === 1 && loans[0].borrower
                ? `Lent to ${loans[0].borrower}`
                : "Lent"}
            </span>
          ) : null;
        })()}
        {foreignLanguages.length > 0 && (
          <span
            className="language-badge"
            title={`Owned in ${foreignLanguages.join(", ")}`}
          >
            {foreignLanguages.length === 1
              ? getLanguageLabel(foreignLanguages[0])
              : `${getLanguageLabel(foreignLanguages[0])}+${foreignLanguages.length - 1}`}
          </span>
        )}
        <span
          className="market-price-badge"
          title="Current market price per copy"
        >
          {formatEuroAmount(valuation.currentValue) ?? "— €"}
        </span>
      </button>
      {selectionMode && (
        <span
          className="card-selection-mark"
          aria-hidden="true"
        >
          {isSelected ? "✓" : ""}
        </span>
      )}
      <div
        className="card-valuation"
        title="Average market value and price change per owned copy, using Scryfall EUR prices and recorded purchase prices."
      >
        <div className="card-printing-meta">
          <Image
            className={`set-symbol ${rarityClass}`}
            src={`https://svgs.scryfall.io/sets/${printing.set_code.toLowerCase()}.svg`}
            alt=""
            aria-hidden="true"
            width={16}
            height={16}
            loading="lazy"
            unoptimized
            style={{ width: 16, height: 16 }}
            onError={(event) => {
              event.currentTarget.style.visibility = "hidden";
            }}
          />
          <strong>{printing.set_code.toUpperCase()}</strong>
          <span>#{printing.collector_number}</span>
        </div>
        <span
          className={
            valuation.absoluteChange === null ||
            valuation.absoluteChange === 0
              ? "neutral"
              : valuation.absoluteChange > 0
                ? "positive"
                : "negative"
          }
        >
          {absoluteChange ?? "unavailable"} (
          {relativeChange ?? "—"})
        </span>
      </div>
    </article>
  );
});

export default function CollectionManager({
  initialCollection,
  initialCollectionVersion,
  initialLocations,
  initialLocationView,
}: CollectionManagerProps) {
  const router = useRouter();
  const locationImageRequestRef = useRef(0);
  const filterIdRef = useRef(0);
  const catalogRefreshStartedRef = useRef(false);
  // The data version the collection and the locations on this page show at
  // least, never newer: set only together with both, loaded with it
  // (refreshCollection).
  const collectionVersionRef = useRef(initialCollectionVersion);
  const [collection, setCollection] = useState(initialCollection);
  // The collection as last shown, for handlers: they write a change into it
  // rather than into the render they came from, which a reload finished
  // since may have replaced (updateCollection).
  const collectionRef = useRef(initialCollection);
  const [locations, setLocations] = useState(initialLocations);
  // Counts every change to the collection or locations shown. A reload that
  // started before one may lack it, so it loads again (refreshCollection).
  const shownChangesRef = useRef(0);
  const selectedLocationView = initialLocationView;
  const [locationDashboardQuery, setLocationDashboardQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [scryfallQuery, setScryfallQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"visual" | "scryfall">("visual");
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [filterGroupOperator, setFilterGroupOperator] =
    useState<FilterGroupOperator>("and");
  const [filterGroups, setFilterGroups] = useState<FilterGroup[]>([
    {
      id: "group-0",
      operator: "and",
      rules: [
        {
          id: "rule-0",
          field: "type_line",
          operator: "equals",
          value: "",
        },
      ],
    },
  ]);
  const [openCardTypeRuleId, setOpenCardTypeRuleId] = useState<string | null>(
    null
  );
  const [activeCardTypeSuggestionIndex, setActiveCardTypeSuggestionIndex] =
    useState(-1);
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [useColorIdentity, setUseColorIdentity] = useState(false);
  const [colorMatchMode, setColorMatchMode] =
    useState<ColorMatchMode>("include");
  const [sortBy, setSortBy] = useState("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [selectedPrintingIds, setSelectedPrintingIds] = useState<number[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savedCopyDefaults, setSavedCopyDefaults] = useState(readCopyDefaults);
  const copyDefaults = savedCopyDefaults.defaults;
  const settingsError = savedCopyDefaults.error;
  const [settingsDraft, setSettingsDraft] = useState(copyDefaults);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isListImportOpen, setIsListImportOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [deckListOpen, setDeckListOpen] = useState(false);
  const [bulkCondition, setBulkCondition] = useState("");
  const [bulkFinish, setBulkFinish] = useState("");
  const [bulkLanguage, setBulkLanguage] = useState("");
  const [bulkLocation, setBulkLocation] = useState("unchanged");
  const [bulkError, setBulkError] = useState("");
  const [locationManagerOpen, setLocationManagerOpen] = useState(false);
  const [newLocationDraft, setNewLocationDraft] =
    useState<LocationDraft>(emptyLocationDraft);
  const [editingLocationId, setEditingLocationId] = useState<number | null>(null);
  const [editingLocationDraft, setEditingLocationDraft] =
    useState<LocationDraft>(emptyLocationDraft);
  const [locationError, setLocationError] = useState("");
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationCoverPickerOpen, setLocationCoverPickerOpen] = useState(false);
  const [locationCoverTarget, setLocationCoverTarget] = useState<
    "new" | number | null
  >(null);
  const [locationImageQuery, setLocationImageQuery] = useState("");
  const [locationImageResults, setLocationImageResults] = useState<ScryfallCard[]>(
    []
  );
  const [locationImageCard, setLocationImageCard] =
    useState<ScryfallCard | null>(null);
  const coverPrintings = useCardPrintings(locationImageCard);
  const locationImagePrintings = coverPrintings.printings;
  const [locationImageLoading, setLocationImageLoading] = useState(false);
  const [locationImageError, setLocationImageError] = useState("");
  const coverPickerBusy = locationImageLoading || coverPrintings.loading;
  const coverPickerError = locationImageError || coverPrintings.error;
  const [searchQuery, setSearchQuery] = useState("");
  const [catalogStatus, setCatalogStatus] =
    useState<CardCatalogStatus | null>(null);
  const [catalogPollVersion, setCatalogPollVersion] = useState(0);
  const cardSearch = useCatalogSearch(
    searchQuery,
    isAddOpen && catalogStatus?.status === "ready"
  );
  const searchResults = cardSearch.results;
  const searching = cardSearch.searching;
  const [selectedSearchCard, setSelectedSearchCard] =
    useState<ScryfallCard | null>(null);
  const {
    printings: cardPrintings,
    loading: loadingPrintings,
    error: printingsError,
  } = useCardPrintings(selectedSearchCard);
  const searchError = cardSearch.error || printingsError;
  const [printingQuery, setPrintingQuery] = useState("");
  const [selectedCard, setSelectedCard] = useState<ScryfallCard | null>(null);
  const [addDraft, setAddDraft] = useState<CopyDraft>(emptyDraft);
  const [autoPurchasePrice, setAutoPurchasePrice] = useState(false);
  const [activeEntry, setActiveEntry] = useState<CollectionEntry | null>(null);
  // Where the card dialog's copies come from: the grid's view, or all.
  const [activeEntryScope, setActiveEntryScope] = useState<"view" | "all">("view");
  const [alertsVersion, setAlertsVersion] = useState(0);
  const [editingCopyId, setEditingCopyId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<CopyDraft>(emptyDraft);
  const [dialogError, setDialogError] = useState("");
  const [pageError, setPageError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [lendOpen, setLendOpen] = useState(false);
  // What every deck's list asks for: the decks' status in the side menu and
  // the conflict overview. Reloaded when copies, locations or a list change.
  // null until the first answer; on an error the side menu shows no status
  // and the conflict overview says so instead of showing nothing missing.
  const [deckNeeds, setDeckNeeds] = useState<DeckNeed[] | null>(null);
  const [needsError, setNeedsError] = useState("");
  const [needsVersion, setNeedsVersion] = useState(0);
  const deckStatusById = useMemo(
    () => deckStatuses(needsError ? [] : (deckNeeds ?? []), collection),
    [deckNeeds, needsError, collection]
  );

  useEffect(() => {
    let active = true;
    getDeckNeeds().then(
      (needs) => {
        if (active) {
          setDeckNeeds(needs);
          setNeedsError("");
        }
      },
      (error) => {
        if (active) {
          setNeedsError(error instanceof Error ? error.message : String(error));
        }
      }
    );
    return () => {
      active = false;
    };
  }, [collection, locations, needsVersion]);

  // For the effects below: the newest refreshCollection, without making
  // them run again whenever the page renders.
  const refreshCollectionFromEffect = useEffectEvent(() => refreshCollection());

  useEffect(() => {
    let active = true;
    let timeoutId: number | undefined;

    async function checkCatalogStatus() {
      try {
        const status = await getCardCatalogStatus();
        if (!active) {
          return;
        }

        setCatalogStatus(status);
        if (status.refreshing) {
          catalogRefreshStartedRef.current = true;
        } else if (
          catalogRefreshStartedRef.current &&
          status.status === "ready"
        ) {
          catalogRefreshStartedRef.current = false;
          try {
            await refreshCollectionFromEffect();
          } catch (error) {
            if (active) {
              setPageError(getErrorMessage(error));
            }
          }
        }
        if (
          ["checking", "downloading", "indexing"].includes(status.status) ||
          status.refreshing
        ) {
          timeoutId = window.setTimeout(
            () => void checkCatalogStatus(),
            1500
          );
        }
      } catch (error) {
        if (active) {
          setCatalogStatus({
            status: "error",
            message: "Could not check the local card catalog.",
            error: getErrorMessage(error),
          });
        }
      }
    }

    void checkCatalogStatus();

    return () => {
      active = false;
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [catalogPollVersion]);

  useEffect(() => {
    // The notice a change on another page left for this one (see
    // navigateWithNotice), whether this page is new or shown again. Taken
    // right away, whatever happens below, so that it cannot turn up later on
    // some other page; set in a microtask, as effects must not set state
    // synchronously.
    const pending = takePendingNotice();
    if (pending) {
      queueMicrotask(() => setNotice(pending));
    }

    // With cacheComponents, Next keeps this page mounted but hidden in React
    // <Activity> after navigating away, and re-runs effects when it is shown
    // again. New props would not reset the state above, and another page may
    // have changed copies or locations meanwhile, so reload both, but only if
    // the data version has changed since this page loaded them: reloading
    // costs more than the page change itself (PERFORMANCE.md, P3). Checked
    // when the page first shows too: Next's router cache (staleTimes in
    // next.config.ts) may build it from a page loaded minutes ago.
    let active = true;
    getCollectionVersion()
      .then((version) =>
        version === collectionVersionRef.current
          ? null
          : refreshCollectionFromEffect()
      )
      .catch((error) => {
        if (active) {
          setPageError(getErrorMessage(error));
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const portfolio = useMemo(
    () => getPortfolioValue(collection, locations),
    [collection, locations]
  );
  const portfolioSegmentsByKey = useMemo(
    () => new Map(portfolio.segments.map((segment) => [segment.key, segment])),
    [portfolio.segments]
  );
  const portfolioGradient = useMemo(() => {
    let start = 0;
    const stops = portfolio.segments.flatMap((segment) => {
      if (segment.value <= 0) {
        return [];
      }
      const end = start + segment.percentage;
      const stop = `${segment.color} ${start}% ${end}%`;
      start = end;
      return [stop];
    });

    return stops.length > 0
      ? `conic-gradient(${stops.join(", ")})`
      : "conic-gradient(#2d3b32 0% 100%)";
  }, [portfolio.segments]);
  const visibleCollection = useMemo(
    () => filterCollectionByLocation(collection, selectedLocationView),
    [collection, selectedLocationView]
  );
  const locationById = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations]
  );
  const visibleLocations = useMemo(() => {
    const query = locationDashboardQuery.trim().toLocaleLowerCase();
    return query
      ? locations.filter((location) =>
          location.name.toLocaleLowerCase().includes(query)
        )
      : locations;
  }, [locations, locationDashboardQuery]);
  const activeLocationDraftValue = selectedLocationView.startsWith("location:")
    ? selectedLocationView.slice("location:".length)
    : "";
  const activeLocation =
    locations.find(
      (location) => selectedLocationView === `location:${location.id}`
    ) ?? null;
  const editingLocation =
    locations.find((location) => location.id === editingLocationId) ?? null;
  const activeLocationName =
    selectedLocationView === "unassigned"
      ? "Unassigned copies"
      : activeLocation?.name ?? "Cards on the shelf";
  const isDashboard = selectedLocationView === "dashboard";
  const isHistory = selectedLocationView === "history";
  const isConflicts = selectedLocationView === "conflicts";
  const isPrint = selectedLocationView === "print";
  const isTrade = selectedLocationView === "trade";
  const isCollectionView = !isDashboard && !isHistory && !isConflicts && !isPrint && !isTrade;
  const visiblePrintings = useMemo(() => {
    const terms = printingQuery
      .trim()
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    if (terms.length === 0) {
      return cardPrintings;
    }

    return cardPrintings.filter((printing) => {
      const searchableText = [
        printing.name,
        printing.set_name,
        printing.set,
        printing.collector_number,
        `#${printing.collector_number}`,
        printing.released_at,
        ...(printing.finishes ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase();
      return terms.every((term) => searchableText.includes(term));
    });
  }, [cardPrintings, printingQuery]);
  const filterOptions = useMemo(() => {
    const optionsByField = new Map<string, string[]>();
    for (const field of FILTER_FIELDS) {
      const options =
        field.options ??
        (field.kind === "select"
          ? Array.from(
              new Set(
                visibleCollection.flatMap((card) =>
                  card.printings.flatMap((printing) => {
                    const rawValue = getFilterFieldValue(card, printing, field);
                    const values = Array.isArray(rawValue)
                      ? rawValue
                      : [rawValue];
                    return values.flatMap((value) =>
                      typeof value === "string" ||
                      typeof value === "number" ||
                      typeof value === "boolean"
                        ? [String(value)]
                        : []
                    );
                  })
                )
              )
            ).sort(compareText)
          : []);
      optionsByField.set(field.key, options);
    }
    return optionsByField;
  }, [visibleCollection]);
  const cardTypeSuggestions = useMemo(
    () => getCardTypeSuggestions(visibleCollection),
    [visibleCollection]
  );
  // Typing shows at once; the grid follows when React has time, so a letter
  // never waits for thousands of tiles (P5).
  const deferredSearchFilter = useDeferredValue(searchFilter);
  const deferredScryfallQuery = useDeferredValue(scryfallQuery);
  const scryfallSearch = useMemo(
    () => parseScryfallSearch(deferredScryfallQuery),
    [deferredScryfallQuery]
  );
  const activeFilterCount = filterGroups.reduce(
    (count, group) =>
      count + group.rules.filter(isFilterRuleComplete).length,
    0
  ) + Number(selectedColors.length > 0);
  const hasActiveSearch =
    searchMode === "scryfall"
      ? scryfallQuery.trim().length > 0
      : searchFilter.trim().length > 0 || activeFilterCount > 0;
  const entries = useMemo(() => {
    const normalizedFilter = deferredSearchFilter.trim().toLocaleLowerCase();

    return visibleCollection
      .flatMap((card) =>
        card.printings.map((printing) => ({ card, printing }))
      )
      .filter(({ card, printing }) => {
        if (searchMode === "scryfall") {
          return scryfallSearch.matches(card, printing);
        }

        const matchesText =
          !normalizedFilter ||
          card.name.toLocaleLowerCase().includes(normalizedFilter);
        return (
          matchesText &&
          matchesFilterGroups(
            card,
            printing,
            filterGroups,
            filterGroupOperator,
            selectedColors.length > 0
              ? matchesColorSelection(
                  card,
                  selectedColors,
                  useColorIdentity,
                  colorMatchMode
                )
              : undefined
          )
        );
      })
      .sort((left, right) => {
        const direction = sortDirection === "asc" ? 1 : -1;
        const compareNames = () => compareText(left.card.name, right.card.name);

        if (sortBy === "quantity") {
          return (
            (left.printing.copies.length - right.printing.copies.length) *
              direction ||
            compareNames() * direction
          );
        }
        if (sortBy === "set") {
          return (
            compareText(left.printing.set_code, right.printing.set_code) *
              direction ||
            compareNames() * direction
          );
        }
        if (sortBy === "purchase-date") {
          const leftDate = getLatestPurchaseDate(left.printing.copies);
          const rightDate = getLatestPurchaseDate(right.printing.copies);
          if (leftDate === null || rightDate === null) {
            if (leftDate === rightDate) {
              return compareNames() * direction;
            }
            return leftDate === null ? 1 : -1;
          }
          return (
            compareText(leftDate, rightDate) * direction ||
            compareNames() * direction
          );
        }
        if (sortBy === "purchase-value") {
          const leftPrice = getAveragePurchasePrice(left.printing.copies);
          const rightPrice = getAveragePurchasePrice(right.printing.copies);
          if (leftPrice === null || rightPrice === null) {
            if (leftPrice === rightPrice) {
              return compareNames() * direction;
            }
            return leftPrice === null ? 1 : -1;
          }
          return (
            (leftPrice - rightPrice) * direction ||
            compareNames() * direction
          );
        }
        if (
          sortBy === "current-value" ||
          sortBy === "absolute-change" ||
          sortBy === "relative-change"
        ) {
          const metric =
            sortBy === "current-value"
              ? "currentValue"
              : sortBy === "absolute-change"
                ? "absoluteChange"
                : "relativeChange";
          const leftValue = getPrintingValuation(left.printing)[metric];
          const rightValue = getPrintingValuation(right.printing)[metric];
          if (leftValue === null || rightValue === null) {
            if (leftValue === rightValue) {
              return compareNames() * direction;
            }
            return leftValue === null ? 1 : -1;
          }
          return (
            (leftValue - rightValue) * direction ||
            compareNames() * direction
          );
        }
        return compareNames() * direction;
      });
  }, [
    visibleCollection,
    searchMode,
    deferredSearchFilter,
    scryfallSearch,
    filterGroups,
    filterGroupOperator,
    selectedColors,
    useColorIdentity,
    colorMatchMode,
    sortBy,
    sortDirection,
  ]);
  const selectedEntries = useMemo(
    () =>
      visibleCollection
        .flatMap((card) =>
          card.printings.map((printing) => ({ card, printing }))
        )
        .filter(({ printing }) => selectedPrintingIds.includes(printing.id)),
    [visibleCollection, selectedPrintingIds]
  );
  const selectedPrintingSet = useMemo(
    () => new Set(selectedPrintingIds),
    [selectedPrintingIds]
  );

  // The grid draws TILE_PAGE tiles and the next ones as you scroll near its
  // end, instead of all of them at once (P5). A new search, filter or sort
  // starts again at the top.
  const tileListKey = JSON.stringify([
    searchMode,
    deferredSearchFilter,
    deferredScryfallQuery,
    filterGroups,
    filterGroupOperator,
    selectedColors,
    useColorIdentity,
    colorMatchMode,
    sortBy,
    sortDirection,
  ]);
  const [shownTiles, setShownTiles] = useState({
    key: tileListKey,
    count: TILE_PAGE,
  });
  // Forgotten, not just passed over: back to the list before a search, the
  // grid would otherwise draw all the tiles scrolled to before at once.
  if (shownTiles.key !== tileListKey) {
    setShownTiles({ key: tileListKey, count: TILE_PAGE });
  }
  const tileCount = shownTiles.key === tileListKey ? shownTiles.count : TILE_PAGE;
  const shownEntries = useMemo(
    () => entries.slice(0, tileCount),
    [entries, tileCount]
  );
  const moreTilesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const marker = moreTilesRef.current;
    if (!marker) {
      return;
    }
    // Still in reach after the next tiles came: the new observer reports it
    // at once, and more follow.
    const observer = new IntersectionObserver(
      (observed) => {
        if (observed.some((item) => item.isIntersecting)) {
          setShownTiles({ key: tileListKey, count: tileCount + TILE_PAGE });
        }
      },
      { rootMargin: "0px 0px 1500px 0px" }
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [tileListKey, tileCount, shownEntries.length, entries.length]);
  const selectedCopyIds = selectedEntries.flatMap(({ printing }) =>
    printing.copies.map((copy) => copy.id)
  );
  const allVisibleSelected =
    entries.length > 0 &&
    entries.every(({ printing }) => selectedPrintingIds.includes(printing.id));

  function createFilterRule(): FilterRule {
    filterIdRef.current += 1;
    return {
      id: `rule-${filterIdRef.current}`,
      field: "type_line",
      operator: "equals",
      value: "",
      format: undefined,
    };
  }

  function addFilterRule(groupId: string) {
    const rule = createFilterRule();
    setFilterGroups((current) =>
      current.map((group) =>
        group.id === groupId
          ? { ...group, rules: [...group.rules, rule] }
          : group
      )
    );
  }

  function selectCardTypeSuggestion(
    groupId: string,
    ruleId: string,
    suggestion: string
  ) {
    const hasOtherEmptyTypeRule = filterGroups.some((group) =>
      group.rules.some(
        (rule) =>
          rule.id !== ruleId &&
          rule.field === "type_line" &&
          rule.value.trim().length === 0
      )
    );
    updateFilterRule(groupId, ruleId, { value: suggestion });
    if (!hasOtherEmptyTypeRule) {
      addFilterRule(groupId);
    }
    setOpenCardTypeRuleId(null);
    setActiveCardTypeSuggestionIndex(-1);
  }

  function addFilterGroup() {
    const rule = createFilterRule();
    filterIdRef.current += 1;
    setFilterGroups((current) => [
      ...current,
      {
        id: `group-${filterIdRef.current}`,
        operator: "and",
        rules: [rule],
      },
    ]);
  }

  function updateFilterRule(
    groupId: string,
    ruleId: string,
    updates: Partial<FilterRule>
  ) {
    setFilterGroups((current) =>
      current.map((group) =>
        group.id === groupId
          ? {
              ...group,
              rules: group.rules.map((rule) =>
                rule.id === ruleId ? { ...rule, ...updates } : rule
              ),
            }
          : group
      )
    );
  }

  function updateFilterGroup(
    groupId: string,
    updates: Partial<FilterGroup>
  ) {
    setFilterGroups((current) =>
      current.map((group) =>
        group.id === groupId ? { ...group, ...updates } : group
      )
    );
  }

  function clearFilters() {
    filterIdRef.current += 1;
    setFilterGroups([
      {
        id: `group-${filterIdRef.current}`,
        operator: "and",
        rules: [createFilterRule()],
      },
    ]);
    setFilterGroupOperator("and");
    setSelectedColors([]);
    setUseColorIdentity(false);
    setColorMatchMode("include");
  }

  function toggleColorFilter(color: string) {
    setSelectedColors((current) => {
      if (current.includes(color)) {
        return current.filter((value) => value !== color);
      }
      if (color === "C") {
        return ["C"];
      }
      return [...current.filter((value) => value !== "C"), color];
    });
  }

  /** Shows a collection; every change to it goes through here. */
  function showCollection(updatedCollection: Card[]) {
    collectionRef.current = updatedCollection;
    shownChangesRef.current += 1;
    setCollection(updatedCollection);
    const printingIds = new Set(
      updatedCollection.flatMap((card) =>
        card.printings.map((printing) => printing.id)
      )
    );
    setSelectedPrintingIds((current) =>
      current.filter((id) => printingIds.has(id))
    );
  }

  /** Shows a change to the locations the backend confirmed. */
  function changeLocations(update: (current: Location[]) => Location[]) {
    shownChangesRef.current += 1;
    setLocations(update);
  }

  /** Loads the collection and the locations again, with the data version
   * both show (PERFORMANCE.md, P3). Should the page show a change while
   * they load, the answer may lack it, so they load again; if that keeps
   * happening, the page keeps what it shows and its version, and reloads
   * when shown again. */
  async function refreshCollection() {
    const loaded = await loadUnlessOvertaken(
      getCollectionState,
      () => shownChangesRef.current
    );
    if (loaded === null) {
      return collectionRef.current;
    }
    collectionVersionRef.current = loaded.version;
    showCollection(loaded.collection);
    setLocations(loaded.locations);
    return loaded.collection;
  }

  /** Writes copy changes the backend confirmed into the collection instead
   * of loading all of it again (PERFORMANCE.md, P4), or loads it if a copy
   * belongs to a printing this page does not have yet. The data version
   * stays the one loaded last, so after leaving, the page reloads once when
   * it shows again. A reload still on its way loads again rather than
   * dropping the change. */
  async function updateCollection(changes: CopyChanges) {
    const updatedCollection = applyCopyChanges(collectionRef.current, changes);
    if (updatedCollection === null) {
      return refreshCollection();
    }
    showCollection(updatedCollection);
    return updatedCollection;
  }

  function syncActiveEntry(updatedCollection: Card[], entry: CollectionEntry) {
    // Opened from the grid: the copies in this view, as when it opened.
    // Opened elsewhere (a price alert) or on a page without a location: the
    // whole collection, or the dialog would find nothing and close.
    const activeCollection =
      activeEntryScope === "view" && isCollectionView
        ? filterCollectionByLocation(updatedCollection, selectedLocationView)
        : updatedCollection;
    const updatedCard = activeCollection.find(
      (card) => card.id === entry.card.id
    );
    const updatedPrinting = updatedCard?.printings.find(
      (printing) => printing.id === entry.printing.id
    );

    setActiveEntry(
      updatedCard && updatedPrinting
        ? { card: updatedCard, printing: updatedPrinting }
        : null
    );
  }

  // Search results and printings follow from searchQuery and
  // selectedSearchCard (useCatalogSearch, useCardPrintings).
  function handleSearchQueryChange(query: string) {
    setSearchQuery(query);
    setPrintingQuery("");
    setSelectedSearchCard(null);
    setSelectedCard(null);
  }

  function handleSelectSearchCard(card: ScryfallCard) {
    setSelectedSearchCard(card);
    setSelectedCard(null);
    setPrintingQuery("");
  }

  async function handleCatalogSync() {
    try {
      setCatalogStatus(await startCardCatalogSync());
      setCatalogPollVersion((version) => version + 1);
    } catch (error) {
      setCatalogStatus({
        status: "error",
        message: "Could not start the card catalog sync.",
        error: getErrorMessage(error),
      });
    }
  }

  function returnToSearchResults() {
    setSelectedSearchCard(null);
    setPrintingQuery("");
    setSelectedCard(null);
  }

  function selectPrinting(printing: ScryfallCard) {
    setSelectedCard(printing);
    const finish = getDefaultFinish(printing, copyDefaults.finish);
    const purchasePrice = getScryfallCurrentEuroPrice(printing, finish);
    setAutoPurchasePrice(true);
    setAddDraft({
      ...createCopyDraft(copyDefaults, finish, activeLocationDraftValue),
      purchase_price: purchasePrice === null ? "" : String(purchasePrice),
    });
  }

  function handleAddDraftChange(draft: CopyDraft) {
    const finishChanged = draft.finish !== addDraft.finish;
    const purchasePriceChanged =
      draft.purchase_price !== addDraft.purchase_price;

    if (purchasePriceChanged) {
      setAutoPurchasePrice(false);
    } else if (finishChanged && autoPurchasePrice && selectedCard) {
      const purchasePrice = getScryfallCurrentEuroPrice(
        selectedCard,
        draft.finish
      );
      draft = {
        ...draft,
        purchase_price: purchasePrice === null ? "" : String(purchasePrice),
      };
    }

    setAddDraft(draft);
  }

  async function handleAddCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCard) {
      return;
    }

    setBusy(true);
    setDialogError("");

    try {
      const { printing } = await importScryfallPrinting(selectedCard.id);
      const added = await createOwnedCopy(printing.id, toCopyInput(addDraft));
      await updateCollection({ added: [added] });
      setIsAddOpen(false);
      setSearchQuery("");
      setPrintingQuery("");
      setSelectedSearchCard(null);
      setSelectedCard(null);
      setAddDraft(
        createCopyDraft(copyDefaults, copyDefaults.finish, activeLocationDraftValue)
      );
      setAutoPurchasePrice(false);
      setNotice(`${selectedCard.name} was added to your collection.`);
    } catch (error) {
      setDialogError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickAdd(entry: CollectionEntry | null = activeEntry) {
    if (!entry) {
      return;
    }

    setBusy(true);
    setDialogError("");
    setPageError("");

    // Same choice as the add flow: the default finish if this printing comes
    // in it, otherwise one it does come in (e.g. Foil for a foil-only promo).
    const printingFinishes = entry.printing.filter_data?.finishes;
    const finish = getDefaultFinish(
      {
        finishes: Array.isArray(printingFinishes)
          ? printingFinishes.filter(
              (value): value is string => typeof value === "string"
            )
          : undefined,
      },
      copyDefaults.finish
    );

    try {
      const added = await createOwnedCopy(
        entry.printing.id,
        toCopyInput(
          createCopyDraft(copyDefaults, finish, activeLocationDraftValue)
        )
      );
      const updatedCollection = await updateCollection({ added: [added] });
      if (activeEntry) {
        syncActiveEntry(updatedCollection, entry);
      }
      setNotice(`Another ${entry.card.name} was added.`);
    } catch (error) {
      if (activeEntry) {
        setDialogError(getErrorMessage(error));
      } else {
        setPageError(getErrorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCopy(
    event: React.FormEvent<HTMLFormElement>,
    copyId: number
  ) {
    event.preventDefault();
    setBusy(true);
    setDialogError("");

    try {
      const updated = await updateOwnedCopy(copyId, toCopyInput(editDraft));
      const updatedCollection = await updateCollection({ updated: [updated] });
      if (activeEntry) {
        syncActiveEntry(updatedCollection, activeEntry);
      }
      setEditingCopyId(null);
      setNotice("Copy details updated.");
    } catch (error) {
      setDialogError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleTrade(copy: OwnedCopy) {
    if (!activeEntry) {
      return;
    }
    setBusy(true);
    setDialogError("");
    try {
      const updated = await updateManyOwnedCopies([copy.id], {
        for_trade: !copy.for_trade,
      });
      const refreshedCollection = await updateCollection({ updated });
      syncActiveEntry(refreshedCollection, activeEntry);
      setNotice(copy.for_trade ? "Copy taken off the trade list." : "Copy put on the trade list.");
    } catch (error) {
      setDialogError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteCopy(copy: OwnedCopy) {
    if (
      !activeEntry ||
      !window.confirm(`Remove this ${activeEntry.card.name} copy from your collection?`)
    ) {
      return;
    }

    setBusy(true);
    setDialogError("");

    try {
      await deleteOwnedCopy(copy.id);
      const refreshedCollection = await updateCollection({ deleted: [copy.id] });
      syncActiveEntry(refreshedCollection, activeEntry);
      setNotice("Copy removed from your collection.");
    } catch (error) {
      setDialogError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function openAddDialog() {
    setNotice("");
    setDialogError("");
    setPageError("");
    setSearchQuery("");
    setPrintingQuery("");
    setSelectedSearchCard(null);
    setSelectedCard(null);
    setAddDraft(
      createCopyDraft(copyDefaults, copyDefaults.finish, activeLocationDraftValue)
    );
    setAutoPurchasePrice(false);
    setIsAddOpen(true);
  }

  function handleSortKeyChange(sortKey: string) {
    setSortBy(sortKey);
    setSortDirection(
      sortKey === "name" || sortKey === "set" ? "asc" : "desc"
    );
  }

  function handleSortDirectionChange(direction: string) {
    if (direction === "asc" || direction === "desc") {
      setSortDirection(direction);
    }
  }

  /** Navigates, and the page arrived at shows `message`. */
  function navigateWithNotice(locationView: string, message: string) {
    if (locationView === selectedLocationView) {
      // No page will be shown, so no effect would pick the notice up.
      setNotice(message);
      return;
    }
    try {
      window.sessionStorage.setItem(pendingNoticeKey, message);
    } catch {
      setNotice(message);
    }
    handleLocationViewChange(locationView);
  }

  function handleLocationViewChange(locationView: string) {
    if (locationView === "all") {
      router.push("/collection");
    } else if (locationView === "unassigned") {
      router.push("/unassigned");
    } else if (locationView.startsWith("location:")) {
      router.push(`/locations/${locationView.slice("location:".length)}`);
    }
  }

  function openLocationCoverPicker(target: "new" | number) {
    locationImageRequestRef.current += 1;
    setLocationCoverTarget(target);
    setLocationImageQuery("");
    setLocationImageResults([]);
    setLocationImageCard(null);
    setLocationImageError("");
    setLocationCoverPickerOpen(true);
  }

  function closeLocationCoverPicker() {
    locationImageRequestRef.current += 1;
    setLocationCoverPickerOpen(false);
    setLocationCoverTarget(null);
    setLocationImageLoading(false);
  }

  async function handleSearchLocationImage(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    const query = locationImageQuery.trim();
    if (query.length < 2) {
      setLocationImageError("Enter at least two characters to search.");
      return;
    }

    const requestId = ++locationImageRequestRef.current;
    setLocationImageLoading(true);
    setLocationImageError("");
    setLocationImageCard(null);
    try {
      const results = await searchCardCatalog(query);
      if (requestId === locationImageRequestRef.current) {
        setLocationImageResults(results.slice(0, 24));
      }
    } catch (error) {
      if (requestId === locationImageRequestRef.current) {
        setLocationImageError(getErrorMessage(error));
      }
    } finally {
      if (requestId === locationImageRequestRef.current) {
        setLocationImageLoading(false);
      }
    }
  }

  // The printings follow from locationImageCard (useCardPrintings).
  function handleSelectLocationImageCard(card: ScryfallCard) {
    if (!card.oracle_id) {
      setLocationImageError("This card does not have a printable card identity.");
      return;
    }
    setLocationImageCard(card);
    setLocationImageError("");
  }

  function returnToLocationImageResults() {
    setLocationImageCard(null);
    setLocationImageError("");
  }

  function handleChooseLocationCover(printing: ScryfallCard) {
    if (locationCoverTarget === null) {
      return;
    }
    if (printing.printing_id === undefined) {
      setLocationImageError("This printing is not available in the local catalog.");
      return;
    }
    if (!printing.image_uris?.art_crop) {
      setLocationImageError("This printing does not have a cropped artwork image.");
      return;
    }

    const cover: Partial<LocationDraft> = {
      cover_printing_id: printing.printing_id,
      cover_image_uri: printing.image_uris.art_crop,
      cover_card_name: printing.name,
      cover_set_code: printing.set,
      cover_collector_number: printing.collector_number,
    };
    if (locationCoverTarget === "new") {
      setNewLocationDraft((current) => ({ ...current, ...cover }));
    } else {
      setEditingLocationDraft((current) => ({ ...current, ...cover }));
    }
    setLocationCoverPickerOpen(false);
    setLocationCoverTarget(null);
  }

  function handleClearLocationCover(target: "new" | number) {
    const cover: Partial<LocationDraft> = {
      cover_printing_id: null,
      cover_image_uri: null,
      cover_card_name: null,
      cover_set_code: null,
      cover_collector_number: null,
    };
    if (target === "new") {
      setNewLocationDraft((current) => ({ ...current, ...cover }));
    } else {
      setEditingLocationDraft((current) => ({ ...current, ...cover }));
    }
  }

  async function handleCreateLocation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newLocationDraft.name.trim();
    if (!name) {
      setLocationError("Enter a location name.");
      return;
    }

    setLocationBusy(true);
    setLocationError("");
    try {
      const location = await createLocation({
        name,
        color: newLocationDraft.color,
        kind: newLocationDraft.kind,
        storage_type: newLocationDraft.storage_type,
        format:
          newLocationDraft.kind === "deck"
            ? newLocationDraft.format.trim() || null
            : null,
        cover_printing_id: newLocationDraft.cover_printing_id,
      });
      changeLocations((current) =>
        [...current, location].sort((left, right) =>
          compareText(left.name, right.name)
        )
      );
      setNewLocationDraft(emptyLocationDraft);
      navigateWithNotice(`location:${location.id}`, `Created ${location.name}.`);
    } catch (error) {
      setLocationError(getErrorMessage(error));
    } finally {
      setLocationBusy(false);
    }
  }

  async function handleSaveLocation(
    event: React.FormEvent<HTMLFormElement>,
    locationId: number
  ) {
    event.preventDefault();
    const name = editingLocationDraft.name.trim();
    if (!name) {
      setLocationError("Enter a location name.");
      return;
    }

    setLocationBusy(true);
    setLocationError("");
    try {
      const location = await updateLocation(locationId, {
        name,
        color: editingLocationDraft.color,
        storage_type: editingLocationDraft.storage_type,
        cover_printing_id: editingLocationDraft.cover_printing_id,
        ...(editingLocationDraft.kind === "deck"
          ? { format: editingLocationDraft.format.trim() || null }
          : {}),
        ...(editingLocationDraft.kind === "lent"
          ? {
              borrower: editingLocationDraft.borrower.trim(),
              ...(editingLocationDraft.lent_at
                ? { lent_at: editingLocationDraft.lent_at }
                : {}),
            }
          : {}),
      });
      changeLocations((current) =>
        current
          .map((item) => (item.id === location.id ? location : item))
          .sort((left, right) => compareText(left.name, right.name))
      );
      setEditingLocationId(null);
      setEditingLocationDraft(emptyLocationDraft);
      setNotice(`Updated ${location.name}.`);
    } catch (error) {
      setLocationError(getErrorMessage(error));
    } finally {
      setLocationBusy(false);
    }
  }

  function countCopiesIn(locationId: number) {
    return collection.reduce(
      (total, card) =>
        total +
        card.printings.reduce(
          (printingTotal, printing) =>
            printingTotal +
            printing.copies.filter((copy) => copy.location_id === locationId)
              .length,
          0
        ),
      0
    );
  }

  async function handleConvertedToDeck(deck: Location) {
    changeLocations((current) =>
      current.map((item) => (item.id === deck.id ? deck : item))
    );
    setEditingLocationId(null);
    setEditingLocationDraft(emptyLocationDraft);
    setLocationManagerOpen(false);
    setNotice(`${deck.name} is now a deck; its page shows the deck list.`);
    try {
      await refreshCollection();
    } catch (error) {
      setPageError(getErrorMessage(error));
    }
  }

  async function handleLoanReturned(message: string) {
    navigateWithNotice("all", message);
    await refreshCollection().catch((error) =>
      setPageError(getErrorMessage(error))
    );
  }

  async function handleLent(loan: Location, copies: number, joined: boolean) {
    setLendOpen(false);
    setSelectedPrintingIds([]);
    setSelectionMode(false);
    setNotice(lendNotice(loan, copies, joined));
    await refreshCollection().catch((error) =>
      setPageError(getErrorMessage(error))
    );
  }

  async function handleDeleteLocation(location: Location) {
    const copyCount = countCopiesIn(location.id);
    const copies = `${copyCount} ${copyCount === 1 ? "copy" : "copies"}`;
    const isDeck = location.kind === "deck";
    const isLoan = location.kind === "lent";
    if (
      !window.confirm(
        isLoan
          ? `Mark the cards lent to ${location.borrower} as returned? Its ${copies} go back to the location they came from, or become unassigned. You can undo this in History.`
          : isDeck
            ? `Delete the deck "${location.name}" and its deck list? Its ${copies} go back to the location they came from, or become unassigned. You can undo this in History.`
            : `Delete "${location.name}"? Its ${copies} will become unassigned. You can undo this in History.`
      )
    ) {
      return;
    }

    setLocationBusy(true);
    setLocationError("");
    try {
      await deleteLocation(location.id);
      changeLocations((current) =>
        current.filter((item) => item.id !== location.id)
      );
      const message = isLoan
        ? `${location.borrower}'s cards are back.`
        : isDeck
          ? `Deleted the deck ${location.name}; its copies went back.`
          : `Deleted ${location.name}; its copies are now unassigned.`;
      const leaving = selectedLocationView === `location:${location.id}`;
      if (leaving) {
        navigateWithNotice("all", message);
      }
      setEditingLocationId(null);
      setEditingLocationDraft(emptyLocationDraft);
      try {
        await refreshCollection();
      } catch (error) {
        setPageError(
          `Location deleted, but the collection could not be refreshed: ${getErrorMessage(error)}`
        );
      }
      if (!leaving) {
        setNotice(message);
      }
    } catch (error) {
      setLocationError(getErrorMessage(error));
    } finally {
      setLocationBusy(false);
    }
  }

  function closeLocationManager() {
    if (locationBusy) {
      return;
    }
    setLocationManagerOpen(false);
    setEditingLocationId(null);
    setEditingLocationDraft(emptyLocationDraft);
    setLocationError("");
  }

  function openSettingsDialog() {
    setSettingsDraft(copyDefaults);
    setSettingsOpen(true);
  }

  function handleSaveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updatedDefaults = {
      ...settingsDraft,
      language: settingsDraft.language.trim(),
    };

    if (!updatedDefaults.language) {
      setSavedCopyDefaults((current) => ({
        ...current,
        error: "Enter a default language.",
      }));
      return;
    }

    if (
      updatedDefaults.format !== NO_DEFAULT_FORMAT &&
      !FORMAT_OPTIONS.some((format) => format.value === updatedDefaults.format)
    ) {
      setSavedCopyDefaults((current) => ({
        ...current,
        error: "Choose a valid default format.",
      }));
      return;
    }

    try {
      window.localStorage.setItem(
        copyDefaultsStorageKey,
        JSON.stringify(updatedDefaults)
      );
      setSavedCopyDefaults({ defaults: updatedDefaults, error: "" });
      setSettingsDraft(updatedDefaults);
      setSettingsOpen(false);
      setNotice("Settings saved.");
    } catch (error) {
      setSavedCopyDefaults((current) => ({
        ...current,
        error: `Could not save settings. ${getErrorMessage(error)}`,
      }));
    }
  }

  function resetSettingsDraft() {
    setSettingsDraft(standardCopyDefaults);
  }

  // Stable, so that the memoized tiles keep their props (P5).
  const openManageDialog = useCallback(
    (entry: CollectionEntry, scope: "view" | "all" = "view") => {
      setNotice("");
      setDialogError("");
      setEditingCopyId(null);
      setActiveEntryScope(scope);
      setActiveEntry(entry);
    },
    []
  );

  function findEntry(printingId: number): CollectionEntry | undefined {
    for (const card of collection) {
      const printing = card.printings.find((item) => item.id === printingId);
      if (printing) {
        return { card, printing };
      }
    }
    return undefined;
  }

  // Price alerts (AP 6.2): shown on every page, the overview and a card's
  // details; a change in one reloads the others.
  const alertProps = {
    version: alertsVersion,
    onOpen: (printingId: number) => {
      const entry = findEntry(printingId);
      if (entry) {
        openManageDialog(entry, "all");
      }
    },
    canOpen: (printingId: number) => findEntry(printingId) !== undefined,
    onChanged: () => setAlertsVersion((current) => current + 1),
  };

  async function handleMarkSelectionForTrade() {
    // Real copies not marked yet: proxies never trade.
    const copyIds = copiesToMark(selectedEntries);
    if (copyIds.length === 0) {
      setNotice("Nothing to mark: these copies are proxies or on the trade list already.");
      return;
    }
    setBusy(true);
    setPageError("");
    try {
      const updated = await updateManyOwnedCopies(copyIds, { for_trade: true });
      await updateCollection({ updated });
      setNotice(
        `Marked ${copyIds.length} ${copyIds.length === 1 ? "copy" : "copies"} for trade. You can undo it in History.`
      );
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const togglePrintingSelection = useCallback((printingId: number) => {
    setSelectedPrintingIds((current) =>
      current.includes(printingId)
        ? current.filter((id) => id !== printingId)
        : [...current, printingId]
    );
  }, []);

  function toggleVisibleSelection() {
    const visibleIds = entries.map(({ printing }) => printing.id);
    setSelectedPrintingIds((current) => {
      if (allVisibleSelected) {
        return current.filter((id) => !visibleIds.includes(id));
      }
      return Array.from(new Set([...current, ...visibleIds]));
    });
  }

  // On a storage location's or deck's page, a ManaBox export is that
  // place's content (AP 7.3); elsewhere, the whole collection's.
  const importTarget =
    activeLocation && (activeLocation.kind === "storage" || activeLocation.kind === "deck")
      ? activeLocation
      : null;

  function openImportDialog() {
    setNotice("");
    setIsImportOpen(true);
  }

  function handleManaBoxImported(message: string) {
    setIsImportOpen(false);
    setNotice(message);
  }

  function handleListImported(message: string) {
    setIsListImportOpen(false);
    setNotice(message);
  }

  async function handleBulkEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const updates: BulkCopyUpdateInput = {};
    if (bulkCondition) {
      updates.condition = bulkCondition;
    }
    if (bulkFinish) {
      updates.finish = bulkFinish;
    }
    if (bulkLanguage.trim()) {
      updates.language = bulkLanguage.trim();
    }
    if (bulkLocation !== "unchanged") {
      updates.location_id =
        bulkLocation === "unassigned"
          ? null
          : Number(bulkLocation.slice("location:".length));
    }

    if (Object.keys(updates).length === 0) {
      setBulkError("Choose at least one field to update.");
      return;
    }

    setBusy(true);
    setBulkError("");

    try {
      const updatedCopies = await updateManyOwnedCopies(
        selectedCopyIds,
        updates
      );
      await updateCollection({ updated: updatedCopies });
      setSelectedPrintingIds([]);
      setBulkEditOpen(false);
      setNotice(`Updated ${updatedCopies.length.toLocaleString(APP_LOCALE)} copies.`);
      setBulkCondition("");
      setBulkFinish("");
      setBulkLanguage("");
      setBulkLocation("unchanged");
    } catch (error) {
      setBulkError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeckListAssigned(copyCount: number, location: Location) {
    await refreshCollection();
    setDeckListOpen(false);
    setNotice(
      `Assigned ${copyCount.toLocaleString(APP_LOCALE)} ${copyCount === 1 ? "copy" : "copies"} to ${location.name}.`
    );
  }

  async function handleBulkDelete() {
    if (selectedCopyIds.length === 0) {
      return;
    }
    const confirmed = window.confirm(
      `Remove ${selectedCopyIds.length} copies from ${selectedEntries.length} selected printings?`
    );
    if (!confirmed) {
      return;
    }

    setBusy(true);
    setPageError("");

    try {
      const result = await deleteManyOwnedCopies(selectedCopyIds);
      await updateCollection({ deleted: selectedCopyIds });
      setSelectedPrintingIds([]);
      setNotice(`Removed ${result.deleted.toLocaleString(APP_LOCALE)} copies.`);
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function renderLocationCard(location: Location) {
    const segment = portfolioSegmentsByKey.get(
      `location:${location.id}`
    );
    if (!segment) {
      return null;
    }

    return (
      <Link
        className={`location-dashboard-card${selectedLocationView === segment.key ? " selected" : ""}`}
        key={location.id}
        href={`/locations/${location.id}`}
        aria-current={selectedLocationView === segment.key ? "page" : undefined}
      >
        <span className="location-dashboard-art" aria-hidden="true">
          {location.cover_image_uri && (
            <Image
              src={location.cover_image_uri}
              alt=""
              width={880}
              height={180}
              unoptimized
            />
          )}
        </span>
        <span
          className="location-dashboard-accent"
          style={{ backgroundColor: location.color }}
          aria-hidden="true"
        />
        <span className="location-dashboard-copy">
          <strong>{location.name}</strong>
          <small>
            {segment.copies.toLocaleString(APP_LOCALE)}{" "}
            {segment.copies === 1 ? "card" : "cards"}
            {location.kind === "lent" && location.lent_at
              ? ` · since ${formatLoanDate(location.lent_at)}`
              : ""}
          </small>
        </span>
        <span className="location-dashboard-value">
          <strong>
            {formatEuroAmount(segment.value) ?? "€0.00"}
          </strong>
          <small
            className={`portfolio-change ${getPortfolioChangeClass(segment.absoluteChange)}`}
          >
            {formatPortfolioChange(
              segment.absoluteChange,
              segment.relativeChange
            )}
          </small>
        </span>
      </Link>
    );
  }

  function renderLocationCards(list: Location[], emptyText: string) {
    return list.length === 0 ? (
      <p className="location-dashboard-empty">{emptyText}</p>
    ) : (
      <div className="location-dashboard-list">{list.map(renderLocationCard)}</div>
    );
  }

  /** ✓ built · the number of copies missing · ○ not built (AP 4.3). */
  function renderDeckStatus(status: DeckStatus | undefined) {
    if (!status) {
      return null;
    }
    const text =
      status.kind === "built"
        ? "built"
        : status.kind === "incomplete"
          ? `${status.missing} ${status.missing === 1 ? "card" : "cards"} missing`
          : "not built";
    return (
      <span className={`deck-status-badge ${status.kind}`} title={`Deck ${text}`}>
        <span aria-hidden="true">
          {status.kind === "built" ? "✓" : status.kind === "incomplete" ? status.missing : "○"}
        </span>
        <span className="visually-hidden">, {text}</span>
      </span>
    );
  }

  function renderLocationLink(location: Location) {
    const isSelected = selectedLocationView === `location:${location.id}`;
    return (
      <Link
        className={`side-navigation-link location-navigation-link${isSelected ? " selected" : ""}`}
        href={`/locations/${location.id}`}
        key={location.id}
        aria-current={isSelected ? "page" : undefined}
        title={
          location.kind === "lent"
            ? describeLoan(location)
            : locationTypeLabel(location)
        }
      >
        <LocationIcon
          kind={location.kind}
          storageType={location.storage_type}
          color={location.color}
        />
        <span className="side-navigation-name">{location.name}</span>
        {location.kind === "deck" && renderDeckStatus(deckStatusById.get(location.id))}
      </Link>
    );
  }

  return (
    <main className="app-shell workspace-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Vexing Bauble home">
          <span className="brand-mark" aria-hidden="true">
            V
          </span>
          <span>VEXING BAUBLE</span>
        </Link>
        <div className="topbar-note">
          <span className="status-dot" />
          YOUR PERSONAL CARD ARCHIVE
        </div>
      </header>

      <div className="workspace-layout">
        <aside className="side-menu">
          <nav className="side-navigation" aria-label="Collection">
            <p className="side-navigation-label">COLLECTION</p>
            <Link
              className={`side-navigation-link${isDashboard ? " selected" : ""}`}
              href="/"
              aria-current={isDashboard ? "page" : undefined}
            >
              <span aria-hidden="true">◉</span>
              Overview
            </Link>
            <Link
              className={`side-navigation-link${selectedLocationView === "all" ? " selected" : ""}`}
              href="/collection"
              aria-current={selectedLocationView === "all" ? "page" : undefined}
            >
              <span aria-hidden="true">▤</span>
              All collection
            </Link>
            <Link
              className={`side-navigation-link${selectedLocationView === "unassigned" ? " selected" : ""}`}
              href="/unassigned"
              aria-current={
                selectedLocationView === "unassigned" ? "page" : undefined
              }
            >
              <span aria-hidden="true">▤</span>
              Unassigned
            </Link>
            <Link
              className={`side-navigation-link${isHistory ? " selected" : ""}`}
              href="/history"
              aria-current={isHistory ? "page" : undefined}
            >
              <span aria-hidden="true">↺</span>
              History
            </Link>
            <Link
              className={`side-navigation-link${isConflicts ? " selected" : ""}`}
              href="/conflicts"
              aria-current={isConflicts ? "page" : undefined}
            >
              <span aria-hidden="true">⇄</span>
              Deck conflicts
            </Link>
            <Link
              className={`side-navigation-link${isPrint ? " selected" : ""}`}
              href="/print"
              aria-current={isPrint ? "page" : undefined}
            >
              <span aria-hidden="true">⎙</span>
              Print proxies
            </Link>
            <Link
              className={`side-navigation-link${isTrade ? " selected" : ""}`}
              href="/trade"
              aria-current={isTrade ? "page" : undefined}
            >
              <span aria-hidden="true">€</span>
              Trade list
            </Link>
            <p className="side-navigation-label side-navigation-locations">
              LOCATIONS
            </p>
            {locations
              .filter((location) => location.kind === "storage")
              .map(renderLocationLink)}
            <p className="side-navigation-label side-navigation-decks">
              DECKS
            </p>
            {locations.some((location) => location.kind === "deck") ? (
              locations
                .filter((location) => location.kind === "deck")
                .map(renderLocationLink)
            ) : (
              <p className="side-navigation-empty">No decks yet</p>
            )}
            {locations.some((location) => location.kind === "lent") && (
              <>
                <p className="side-navigation-label side-navigation-decks">
                  LENT OUT
                </p>
                {locations
                  .filter((location) => location.kind === "lent")
                  .map(renderLocationLink)}
              </>
            )}
            <button
              type="button"
              className="side-navigation-manage"
              onClick={() => {
                setLocationError("");
                setLocationManagerOpen(true);
              }}
              disabled={locationBusy}
            >
              <span aria-hidden="true">＋</span>
              Manage locations
            </button>
          </nav>
        </aside>

        <div className="workspace-content">
      <PriceAlertsBanner {...alertProps} />
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">THE COLLECTION</p>
          <h1>
            {isDashboard
              ? "Collection overview"
              : isHistory
                ? "History"
                : isConflicts
                  ? "Deck conflicts"
                  : isPrint
                    ? "Print proxies"
                    : isTrade
                      ? "Trade list"
                      : activeLocation?.name ?? activeLocationName}
          </h1>
          <p className="hero-description">
            {isDashboard
              ? "Your collection at a glance."
              : isHistory
                ? "Every change to your copies and locations, and the way back."
                : isConflicts
                  ? "Cards several decks want, and what is missing to have them all built at once."
                  : isPrint
                    ? "Cards at their real size, nine to a page, to cut out and sleeve."
                  : isTrade
                    ? "Copies to trade or sell: marked by you, or more than your decks need."
                  : activeLocation?.kind === "deck"
                  ? "The deck list, and the copies that are in the deck."
                  : activeLocation?.kind === "lent"
                    ? `${describeLoan(activeLocation)}.`
                    : "Every printing, every copy, all in one place."}
          </p>
        </div>
        {isCollectionView && <div className="hero-actions">
          <button
            className="secondary-button settings-button"
            onClick={openSettingsDialog}
            disabled={busy}
          >
            Settings
          </button>
          <button
            className="secondary-button import-mana-button"
            onClick={openImportDialog}
            disabled={busy}
            title={
              importTarget
                ? `Compare a ManaBox export of ${importTarget.name} with its cards`
                : "Compare a ManaBox export of your collection with it"
            }
          >
            {importTarget ? "↑ Import ManaBox CSV here" : "↑ Import ManaBox CSV"}
          </button>
          <button
            className="secondary-button list-import-button"
            onClick={() => {
              setNotice("");
              setIsListImportOpen(true);
            }}
            disabled={busy}
            title="Add new copies from a pasted list, e.g. a precon's deck list"
          >
            + Add from a list
          </button>
          <button
            className="secondary-button export-button"
            onClick={() => setIsExportOpen(true)}
            disabled={busy}
          >
            ↓ Export
          </button>
          <button
            className="secondary-button deck-list-button"
            onClick={() => setDeckListOpen(true)}
            disabled={busy}
            title="Move copies you own into a location, following a card list"
          >
            Assign copies from a list
          </button>
          <button
            className="primary-button add-button"
            onClick={openAddDialog}
            disabled={busy}
          >
            <span aria-hidden="true">+</span>
            Add a card
          </button>
        </div>}
      </section>

      {isCollectionView && catalogStatus &&
        (catalogStatus.status !== "ready" ||
          catalogStatus.refreshing ||
          catalogStatus.error) && (
          <section
            className="catalog-home-warning"
            role="status"
            aria-label="Local card catalog status"
          >
            <div>
              <p className="eyebrow">LOCAL CARD CATALOG</p>
              <strong>
                {catalogStatus.status === "missing"
                  ? "Card search needs an initial download"
                  : catalogStatus.message}
              </strong>
              {catalogStatus.status === "missing" && (
                <p>
                  This one-time download is about 80 MB and may take a few
                  minutes.
                </p>
              )}
              {catalogStatus.error && (
                <p className="catalog-home-error">{catalogStatus.error}</p>
              )}
            </div>
            {(catalogStatus.status === "missing" ||
              catalogStatus.status === "error" ||
              catalogStatus.error) && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => void handleCatalogSync()}
              >
                {catalogStatus.status === "missing"
                  ? "Download catalog"
                  : "Retry catalog sync"}
              </button>
            )}
          </section>
        )}

      {isDashboard && <section className="portfolio-dashboard" aria-labelledby="portfolio-title">
        <div className="portfolio-dashboard-heading">
          <div>
            <p className="eyebrow">YOUR COLLECTION</p>
            <h2 id="portfolio-title">Collection</h2>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setLocationError("");
              setLocationManagerOpen(true);
            }}
            disabled={locationBusy}
          >
            Manage locations
          </button>
        </div>
        <div className="portfolio-chart" aria-label="Value share by location">
          <div
            className="portfolio-donut"
            role="img"
            aria-label={`Collection value ${formatEuroAmount(portfolio.total) ?? "0 euros"} across ${portfolio.totalCopies.toLocaleString(APP_LOCALE)} cards`}
            style={{ background: portfolioGradient }}
          >
            <div className="portfolio-donut-center">
              <span
                className={`portfolio-change ${getPortfolioChangeClass(portfolio.absoluteChange)}`}
              >
                {formatPortfolioChange(
                  portfolio.absoluteChange,
                  portfolio.relativeChange
                )}
              </span>
              <strong>{formatEuroAmount(portfolio.total) ?? "€0.00"}</strong>
              <span className="portfolio-donut-count">
                {portfolio.totalCopies.toLocaleString(APP_LOCALE)}{" "}
                {portfolio.totalCopies === 1 ? "card" : "cards"}
              </span>
            </div>
          </div>
        </div>
        {portfolio.unpricedCopies > 0 && (
          <p className="portfolio-note">
            {portfolio.unpricedCopies.toLocaleString(APP_LOCALE)}{" "}
            {portfolio.unpricedCopies === 1 ? "copy has" : "copies have"} no
            current market price and are excluded from the total.
          </p>
        )}
        <div className="location-dashboard-heading">
          <div>
            <p className="eyebrow">OVER TIME</p>
            <h3>Value over time</h3>
          </div>
        </div>
        <PriceHistoryView />
        <div className="location-dashboard-heading">
          <div>
            <p className="eyebrow">WATCHING PRICES</p>
            <h3>Price alerts</h3>
          </div>
        </div>
        <PriceAlertsOverview {...alertProps} />
        <div className="location-dashboard-heading">
          <div>
            <p className="eyebrow">YOUR LOCATIONS</p>
            <h3>Locations</h3>
          </div>
          {locations.length > 0 && (
            <label className="location-dashboard-search">
              <span className="search-icon" aria-hidden="true">
                ⌕
              </span>
              <input
                type="search"
                aria-label="Search locations"
                placeholder="Search locations"
                value={locationDashboardQuery}
                onChange={(event) =>
                  setLocationDashboardQuery(event.target.value)
                }
              />
            </label>
          )}
        </div>
        {locations.length === 0 ? (
          <div className="location-dashboard-empty">
            <p>Create a location to group your cards and track its value.</p>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setLocationError("");
                setLocationManagerOpen(true);
              }}
            >
              Create a location
            </button>
          </div>
        ) : (
          <>
            {renderLocationCards(
              visibleLocations.filter((location) => location.kind === "storage"),
              locationDashboardQuery.trim()
                ? `No locations match "${locationDashboardQuery.trim()}".`
                : "No storage locations yet."
            )}
            <div className="location-dashboard-heading location-dashboard-decks">
              <div>
                <p className="eyebrow">YOUR DECKS</p>
                <h3>Decks</h3>
              </div>
            </div>
            {renderLocationCards(
              visibleLocations.filter((location) => location.kind === "deck"),
              locationDashboardQuery.trim()
                ? `No decks match "${locationDashboardQuery.trim()}".`
                : "No decks yet. Create one with Manage locations, or turn a location into a deck."
            )}
            {locations.some((location) => location.kind === "lent") && (
              <>
                <div className="location-dashboard-heading location-dashboard-decks">
                  <div>
                    <p className="eyebrow">LENT OUT</p>
                    <h3>Lent out</h3>
                  </div>
                </div>
                {renderLocationCards(
                  visibleLocations.filter((location) => location.kind === "lent"),
                  `No loans match "${locationDashboardQuery.trim()}".`
                )}
              </>
            )}
          </>
        )}
      </section>}

      {isHistory && (
        <HistoryView onChanged={refreshCollection} />
      )}

      {isConflicts && (
        <DeckConflictsView
          needs={deckNeeds}
          error={needsError}
          onRetry={() => setNeedsVersion((version) => version + 1)}
          collection={collection}
          locations={locations}
        />
      )}

      {isTrade && (
        <TradeView
          collection={collection}
          locations={locations}
          needs={needsError ? null : deckNeeds}
          needsError={needsError}
          onRetry={() => setNeedsVersion((version) => version + 1)}
          onCopiesChanged={refreshCollection}
        />
      )}

      {isPrint && (
        <PrintView collection={collection} onCopiesChanged={refreshCollection} />
      )}

      {isCollectionView && activeLocation?.kind === "deck" && (
        <DeckListView
          // A deck of its own per deck: nothing of the last one (a notice
          // with its Undo, a reload on its way) carries over.
          key={activeLocation.id}
          deckId={activeLocation.id}
          collection={collection}
          locations={locations}
          onCopiesMoved={refreshCollection}
          onListChanged={() => setNeedsVersion((version) => version + 1)}
        />
      )}

      {isCollectionView && activeLocation?.kind === "lent" && (
        <LoanBanner
          key={activeLocation.id}
          loan={activeLocation}
          copies={countCopiesIn(activeLocation.id)}
          value={formatEuroAmount(
            portfolioSegmentsByKey.get(`location:${activeLocation.id}`)?.value ?? 0
          )}
          onReturned={(message) => void handleLoanReturned(message)}
        />
      )}

      {isCollectionView && <section className="collection-section">
        <div className="section-heading">
          <div className="inventory-heading">
            {activeLocation && (
              <div
                className="selected-location-cover"
                style={{
                  backgroundColor: activeLocation.color,
                  borderColor: activeLocation.color,
                }}
              >
                {activeLocation.cover_image_uri && (
                  <Image
                    src={activeLocation.cover_image_uri}
                    alt={`${activeLocation.name} cover artwork`}
                    width={420}
                    height={170}
                    unoptimized
                  />
                )}
              </div>
            )}
            <div>
              <p className="eyebrow">YOUR INVENTORY</p>
              <h2>
                {selectedLocationView === "all"
                  ? "Cards on the shelf"
                  : selectedLocationView === "unassigned"
                    ? "Unassigned copies"
                    : `Cards in ${activeLocationName}`}
              </h2>
            </div>
          </div>
          <span className="result-count">
            {entries.length} {entries.length === 1 ? "printing" : "printings"}
          </span>
        </div>

        <div className="toolbar">
          <div className="search-mode-toggle" role="group" aria-label="Search mode">
            <button
              type="button"
              aria-pressed={searchMode === "visual"}
              className={searchMode === "visual" ? "active" : ""}
              onClick={() => setSearchMode("visual")}
            >
              Visual filters
            </button>
            <button
              type="button"
              aria-pressed={searchMode === "scryfall"}
              className={searchMode === "scryfall" ? "active" : ""}
              onClick={() => setSearchMode("scryfall")}
            >
              Scryfall syntax
            </button>
          </div>
          <label className="search-field">
            <span aria-hidden="true" className="search-icon">⌕</span>
            <input
              aria-label={
                searchMode === "visual"
                  ? "Search card names"
                  : "Search with Scryfall syntax"
              }
              placeholder={
                searchMode === "visual"
                  ? "Search card names..."
                  : "Try t:creature c:uw mv<=3"
              }
              type="search"
              value={searchMode === "visual" ? searchFilter : scryfallQuery}
              onChange={(event) =>
                searchMode === "visual"
                  ? setSearchFilter(event.target.value)
                  : setScryfallQuery(event.target.value)
              }
            />
            {(searchMode === "visual" ? searchFilter : scryfallQuery) && (
              <button
                className="clear-search"
                aria-label="Clear search"
                onClick={() =>
                  searchMode === "visual"
                    ? setSearchFilter("")
                    : setScryfallQuery("")
                }
              >
                ×
              </button>
            )}
          </label>
          {searchMode === "visual" && (
            <button
              className={`filter-toggle${filterPanelOpen ? " active" : ""}`}
              aria-expanded={filterPanelOpen}
              aria-controls="collection-filter-panel"
              onClick={() => setFilterPanelOpen((open) => !open)}
            >
              <span aria-hidden="true">☷</span>
              Filters
              {activeFilterCount > 0 && (
                <span className="filter-count">{activeFilterCount}</span>
              )}
            </button>
          )}
          <label className="toolbar-select">
            <span>SORT BY</span>
            <select
              aria-label="Sort collection by"
              value={sortBy}
              onChange={(event) => handleSortKeyChange(event.target.value)}
            >
              <option value="name">Name</option>
              <option value="set">Set</option>
              <option value="quantity">Quantity</option>
              <option value="purchase-date">Purchase date</option>
              <option value="purchase-value">Purchase value</option>
              <option value="current-value">Current value (€ / copy)</option>
              <option value="absolute-change">Value change (€ / copy)</option>
              <option value="relative-change">Value change (%)</option>
            </select>
          </label>
          <label className="toolbar-select">
            <span>DIRECTION</span>
            <select
              aria-label="Sort direction"
              value={sortDirection}
              onChange={(event) =>
                handleSortDirectionChange(event.target.value)
              }
            >
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          </label>
        </div>

        {searchMode === "scryfall" && (
          <div className="scryfall-search-feedback" aria-live="polite">
            <p>
              Search only your current collection. Terms combine with AND;
              use <code>or</code> and parentheses to group alternatives.
            </p>
            {scryfallSearch.syntaxErrors.length > 0 && (
              <p className="scryfall-search-warning" role="status">
                Query syntax issue: {scryfallSearch.syntaxErrors.join(" ")}
                Supported parts are still applied.
              </p>
            )}
            {scryfallSearch.unsupportedTerms.length > 0 && (
              <p className="scryfall-search-warning" role="status">
                Unsupported terms ignored:{" "}
                {scryfallSearch.unsupportedTerms.join(", ")}. Supported query
                parts are still applied.
              </p>
            )}
          </div>
        )}

        {searchMode === "visual" && filterPanelOpen && (
          <section
            className="filter-panel"
            id="collection-filter-panel"
            aria-label="Collection filters"
          >
            <div className="filter-panel-header">
              <div>
                <strong>Filter your collection</strong>
                <span>Combine card and printing details to narrow the list.</span>
              </div>
              <label className="filter-logic-select">
                <span>Between groups</span>
                <select
                  aria-label="Combine filter groups"
                  value={filterGroupOperator}
                  onChange={(event) =>
                    setFilterGroupOperator(
                      event.target.value === "or" ? "or" : "and"
                    )
                  }
                >
                  <option value="and">Match all groups</option>
                  <option value="or">Match any group</option>
                </select>
              </label>
            </div>

            <div className="filter-color-section">
              <div className="filter-color-heading">
                <strong>Color</strong>
                <span>
                  {colorMatchMode === "include"
                    ? "Cards must have all selected colors."
                    : colorMatchMode === "exactly"
                      ? "Cards must match the selected colors exactly."
                      : "Cards may only have the selected colors."}
                </span>
              </div>
              <div className="filter-color-options">
                {COLOR_FILTERS.map((color) => {
                  const selected = selectedColors.includes(color.value);
                  return (
                    <button
                      className={`color-filter-chip color-${color.value.toLowerCase()}${selected ? " selected" : ""}`}
                      key={color.value}
                      type="button"
                      aria-label={`Filter by ${color.label}`}
                      aria-pressed={selected}
                      title={color.label}
                      onClick={() => toggleColorFilter(color.value)}
                    >
                      <Image
                        src={`https://svgs.scryfall.io/card-symbols/${color.value}.svg`}
                        alt=""
                        aria-hidden="true"
                        width={30}
                        height={30}
                        unoptimized
                      />
                    </button>
                  );
                })}
              </div>
              <label className="color-match-select">
                <span>Match</span>
                <select
                  aria-label="Match selected colors"
                  value={colorMatchMode}
                  onChange={(event) =>
                    setColorMatchMode(
                      event.target.value as ColorMatchMode
                    )
                  }
                >
                  <option value="include">Include these colors</option>
                  <option value="exactly">Exactly these colors</option>
                  <option value="at-most">At most these colors</option>
                </select>
              </label>
              <label className="color-identity-toggle">
                <input
                  type="checkbox"
                  checked={useColorIdentity}
                  onChange={(event) =>
                    setUseColorIdentity(event.target.checked)
                  }
                />
                <span>Use color identity</span>
              </label>
            </div>

            <div className="filter-groups">
              {filterGroups.map((group, groupIndex) => (
                <div className="filter-group" key={group.id}>
                  <div className="filter-group-heading">
                    <strong>Group {groupIndex + 1}</strong>
                    <label className="filter-logic-select">
                      <span>Match</span>
                      <select
                        aria-label={`Combine filters in group ${groupIndex + 1}`}
                        value={group.operator}
                        onChange={(event) =>
                          updateFilterGroup(group.id, {
                            operator:
                              event.target.value === "or" ? "or" : "and",
                          })
                        }
                      >
                        <option value="and">All filters</option>
                        <option value="or">Any filter</option>
                      </select>
                    </label>
                    {filterGroups.length > 1 && (
                      <button
                        className="filter-remove-button"
                        aria-label={`Remove group ${groupIndex + 1}`}
                        onClick={() =>
                          setFilterGroups((current) =>
                            current.filter((item) => item.id !== group.id)
                          )
                        }
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {group.rules.map((rule) => {
                    const field = getFilterField(rule.field);
                    const choices = filterOptions.get(field.key) ?? [];
                    const allCardTypeSuggestions = [
                      ...cardTypeSuggestions.supertypes,
                      ...cardTypeSuggestions.cardTypes,
                      ...cardTypeSuggestions.subtypes,
                    ];
                    const previousTypeTerms = group.rules
                      .slice(
                        0,
                        group.rules.findIndex(
                          (candidate) => candidate.id === rule.id
                        )
                      )
                      .filter(
                        (candidate) => candidate.field === "type_line"
                      )
                      .flatMap((candidate) =>
                        candidate.value.trim().split(/\s+/)
                      )
                      .filter(Boolean);
                    const cardTypeNameByLowercase = new Map(
                      Object.keys(cardTypeSuggestions.subtypesByCardType).map(
                        (type) => [type.toLocaleLowerCase(), type]
                      )
                    );
                    const contextualCardTypes = Array.from(
                      new Set(
                        previousTypeTerms.flatMap((type) => {
                          const cardType = cardTypeNameByLowercase.get(
                            type.toLocaleLowerCase()
                          );
                          return cardType ? [cardType] : [];
                        })
                      )
                    );
                    const contextualSubtypeGroups = contextualCardTypes
                      .map((type) => ({
                        label: `${type} types`,
                        suggestions:
                          cardTypeSuggestions.subtypesByCardType[type] ?? [],
                      }))
                      .filter((group) => group.suggestions.length > 0);
                    const contextualSubtypeSuggestions = new Set(
                      contextualSubtypeGroups.flatMap(
                        (group) => group.suggestions
                      )
                    );
                    const initialCardTypeSuggestionGroups = [
                      {
                        label: "Supertypes",
                        suggestions: cardTypeSuggestions.supertypes,
                      },
                      ...contextualSubtypeGroups,
                      {
                        label: "Card types",
                        suggestions: cardTypeSuggestions.cardTypes,
                      },
                      {
                        label:
                          contextualSubtypeGroups.length > 0
                            ? "Other subtypes"
                            : "Subtypes",
                        suggestions: cardTypeSuggestions.subtypes.filter(
                          (suggestion) =>
                            !contextualSubtypeSuggestions.has(suggestion)
                        ),
                      },
                    ].filter((suggestionGroup) =>
                      suggestionGroup.suggestions.length > 0
                    );
                    const cardTypeQuery = rule.value
                      .trim()
                      .toLocaleLowerCase();
                    const visibleCardTypeSuggestions = cardTypeQuery
                      ? allCardTypeSuggestions.filter((suggestion) =>
                          suggestion.toLocaleLowerCase().includes(cardTypeQuery)
                        )
                      : allCardTypeSuggestions;
                    const cardTypeSuggestionListId = `card-types-${group.id}-${rule.id}`;
                    const isCardTypeSuggestionListOpen =
                      openCardTypeRuleId === rule.id;
                    const renderCardTypeSuggestion = (
                      suggestion: string,
                      index: number
                    ) => (
                      <div
                        aria-selected={activeCardTypeSuggestionIndex === index}
                        className={`card-type-suggestion-option${activeCardTypeSuggestionIndex === index ? " active" : ""}`}
                        id={`${cardTypeSuggestionListId}-option-${index}`}
                        key={`${suggestion}-${index}`}
                        onClick={() =>
                          selectCardTypeSuggestion(
                            group.id,
                            rule.id,
                            suggestion
                          )
                        }
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() =>
                          setActiveCardTypeSuggestionIndex(index)
                        }
                        role="option"
                      >
                        {suggestion}
                      </div>
                    );
                    const operators: {
                      value: FilterOperator;
                      label: string;
                    }[] =
                      field.kind === "number" || field.kind === "date"
                        ? [
                            { value: "equals", label: "is" },
                            { value: "at-least", label: "at least" },
                            { value: "at-most", label: "at most" },
                          ]
                        : field.kind === "number-text"
                          ? [
                              { value: "contains", label: "contains" },
                              { value: "equals", label: "is" },
                              { value: "at-least", label: "at least" },
                              { value: "at-most", label: "at most" },
                            ]
                          : field.kind === "type"
                            ? [
                                { value: "equals", label: "is" },
                                { value: "is-not", label: "is not" },
                              ]
                            : field.kind === "boolean"
                              ? [
                                  { value: "equals", label: "is" },
                                  { value: "is-not", label: "is not" },
                                ]
                            : field.kind === "legality"
                              ? [{ value: "equals", label: "is" }]
                            : [
                                { value: "contains", label: "contains" },
                                { value: "equals", label: "is" },
                              ];

                    return (
                      <div
                        className={`filter-rule${field.kind === "boolean" ? " binary-filter-rule" : ""}`}
                        key={rule.id}
                      >
                        <label>
                          <span className="visually-hidden">Card property</span>
                          <select
                            aria-label="Card property"
                            value={rule.field}
                            onChange={(event) => {
                              const nextField = getFilterField(
                                event.target.value
                              );
                              const defaultOperator: FilterOperator =
                                nextField.kind === "number" ||
                                nextField.kind === "date" ||
                                nextField.kind === "boolean" ||
                                nextField.kind === "legality" ||
                                nextField.kind === "type"
                                  ? "equals"
                                  : "contains";
                              updateFilterRule(group.id, rule.id, {
                                field: nextField.key,
                                operator: defaultOperator,
                                value:
                                  nextField.kind === "legality" ? "legal" : "",
                                format:
                                  nextField.kind === "legality" &&
                                  copyDefaults.format !== NO_DEFAULT_FORMAT
                                    ? copyDefaults.format
                                    : undefined,
                              });
                            }}
                          >
                            {FILTER_FIELD_GROUPS.map((fieldGroup) => (
                              <optgroup
                                key={fieldGroup.label}
                                label={fieldGroup.label}
                              >
                                {fieldGroup.fields.map((option) => (
                                  <option key={option.key} value={option.key}>
                                    {option.label}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                        </label>
                        {field.kind !== "legality" && (
                          <label>
                            <span className="visually-hidden">Match operator</span>
                            <select
                              aria-label="Match operator"
                              value={rule.operator}
                              onChange={(event) =>
                                updateFilterRule(group.id, rule.id, {
                                  operator: event.target.value as FilterOperator,
                                })
                              }
                            >
                              {operators.map((operator) => (
                                <option
                                  key={operator.value}
                                  value={operator.value}
                                >
                                  {operator.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {field.kind === "legality" ? (
                          <>
                            <label>
                              <span className="visually-hidden">
                                Legality format
                              </span>
                              <select
                                aria-label="Legality format"
                                value={rule.format ?? ""}
                                onChange={(event) =>
                                  updateFilterRule(group.id, rule.id, {
                                    format: event.target.value,
                                  })
                                }
                              >
                                <option value="">Choose format</option>
                                {FORMAT_OPTIONS.map((format) => (
                                  <option
                                    key={format.value}
                                    value={format.value}
                                  >
                                    {format.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              <span className="visually-hidden">
                                Legality status
                              </span>
                              <select
                                aria-label="Legality status"
                                value={rule.value}
                                onChange={(event) =>
                                  updateFilterRule(group.id, rule.id, {
                                    value: event.target.value,
                                  })
                                }
                              >
                                {LEGALITY_OPTIONS.map((legality) => (
                                  <option
                                    key={legality.value}
                                    value={legality.value}
                                  >
                                    {legality.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </>
                        ) : field.kind === "boolean" ? null : field.kind === "type" ? (
                          <label>
                            <span className="visually-hidden">Card type</span>
                            <div className="card-type-autocomplete">
                              <input
                                aria-label="Card type"
                                aria-activedescendant={
                                  isCardTypeSuggestionListOpen &&
                                  activeCardTypeSuggestionIndex >= 0 &&
                                  activeCardTypeSuggestionIndex <
                                    visibleCardTypeSuggestions.length
                                    ? `${cardTypeSuggestionListId}-option-${activeCardTypeSuggestionIndex}`
                                    : undefined
                                }
                                aria-autocomplete="list"
                                aria-controls={cardTypeSuggestionListId}
                                aria-expanded={
                                  isCardTypeSuggestionListOpen
                                }
                                autoComplete="off"
                                onBlur={() => {
                                  setOpenCardTypeRuleId(null);
                                  setActiveCardTypeSuggestionIndex(-1);
                                }}
                                onChange={(event) => {
                                  updateFilterRule(group.id, rule.id, {
                                    value: event.target.value,
                                  });
                                  setOpenCardTypeRuleId(rule.id);
                                  setActiveCardTypeSuggestionIndex(0);
                                }}
                                onFocus={() => {
                                  setOpenCardTypeRuleId(rule.id);
                                  setActiveCardTypeSuggestionIndex(0);
                                }}
                                onKeyDown={(event) => {
                                  if (
                                    event.key === "ArrowDown" ||
                                    event.key === "ArrowUp"
                                  ) {
                                    event.preventDefault();
                                    setOpenCardTypeRuleId(rule.id);
                                    if (
                                      visibleCardTypeSuggestions.length === 0
                                    ) {
                                      setActiveCardTypeSuggestionIndex(-1);
                                      return;
                                    }
                                    const step =
                                      event.key === "ArrowDown" ? 1 : -1;
                                    setActiveCardTypeSuggestionIndex(
                                      (current) =>
                                        Math.min(
                                          Math.max(
                                            current < 0 ? 0 : current + step,
                                            0
                                          ),
                                          visibleCardTypeSuggestions.length - 1
                                        )
                                    );
                                  } else if (
                                    event.key === "Enter" &&
                                    isCardTypeSuggestionListOpen &&
                                    visibleCardTypeSuggestions[
                                      activeCardTypeSuggestionIndex
                                    ]
                                  ) {
                                    event.preventDefault();
                                    selectCardTypeSuggestion(
                                      group.id,
                                      rule.id,
                                      visibleCardTypeSuggestions[
                                        activeCardTypeSuggestionIndex
                                      ]
                                    );
                                  } else if (event.key === "Escape") {
                                    setOpenCardTypeRuleId(null);
                                    setActiveCardTypeSuggestionIndex(-1);
                                  }
                                }}
                                placeholder="Choose or enter a card type"
                                role="combobox"
                                value={rule.value}
                              />
                              {isCardTypeSuggestionListOpen && (
                                <div
                                  className="card-type-suggestion-list"
                                  id={cardTypeSuggestionListId}
                                  role="listbox"
                                >
                                  {cardTypeQuery ? (
                                    visibleCardTypeSuggestions.length > 0 ? (
                                      visibleCardTypeSuggestions.map(
                                        renderCardTypeSuggestion
                                      )
                                    ) : (
                                      <div className="card-type-suggestion-empty">
                                        No matching card types
                                      </div>
                                    )
                                  ) : (
                                    initialCardTypeSuggestionGroups.map(
                                      (suggestionGroup) => {
                                        const groupOffset =
                                          initialCardTypeSuggestionGroups
                                            .slice(
                                              0,
                                              initialCardTypeSuggestionGroups.indexOf(
                                                suggestionGroup
                                              )
                                            )
                                            .reduce(
                                              (count, item) =>
                                                count +
                                                item.suggestions.length,
                                              0
                                            );
                                        return (
                                          <div
                                            aria-label={
                                              suggestionGroup.label
                                            }
                                            key={suggestionGroup.label}
                                            role="group"
                                          >
                                            <div className="card-type-suggestion-heading">
                                              {suggestionGroup.label}
                                            </div>
                                            {suggestionGroup.suggestions.map(
                                              (suggestion, index) =>
                                                renderCardTypeSuggestion(
                                                  suggestion,
                                                  groupOffset + index
                                                )
                                            )}
                                          </div>
                                        );
                                      }
                                    )
                                  )}
                                </div>
                              )}
                            </div>
                          </label>
                        ) : field.kind === "select" && choices.length > 0 ? (
                          <label>
                            <span className="visually-hidden">Value</span>
                            <select
                              aria-label="Filter value"
                              value={rule.value}
                              onChange={(event) =>
                                updateFilterRule(group.id, rule.id, {
                                  value: event.target.value,
                                })
                              }
                            >
                              <option value="">Choose…</option>
                              {choices.map((choice) => (
                                <option key={choice} value={choice}>
                                  {formatFilterOption(choice)}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <label>
                            <span className="visually-hidden">Value</span>
                            <input
                              aria-label="Filter value"
                              type={
                                field.kind === "number"
                                  ? "number"
                                  : field.kind === "date"
                                    ? "date"
                                    : "text"
                              }
                              step={field.kind === "number" ? "any" : undefined}
                              placeholder={
                                field.kind === "number-text"
                                  ? "Value (e.g. 3 or *)"
                                  : "Enter a value"
                              }
                              value={rule.value}
                              onChange={(event) =>
                                updateFilterRule(group.id, rule.id, {
                                  value: event.target.value,
                                })
                              }
                            />
                          </label>
                        )}
                        <button
                          className="filter-remove-button"
                          aria-label="Remove filter"
                          onClick={() =>
                            updateFilterGroup(group.id, {
                              rules: group.rules.filter(
                                (item) => item.id !== rule.id
                              ),
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}

                  <button
                    className="filter-add-button"
                    onClick={() => addFilterRule(group.id)}
                  >
                    + Add filter
                  </button>
                </div>
              ))}
            </div>

            <div className="filter-panel-actions">
              <button className="filter-add-button" onClick={addFilterGroup}>
                + Add filter group
              </button>
              <button
                className="text-button"
                onClick={clearFilters}
                disabled={activeFilterCount === 0}
              >
                Clear filters
              </button>
            </div>
          </section>
        )}

        <div className="selection-toolbar">
          <div className="selection-tools">
            <button
              className={`selection-mode-button${selectionMode ? " active" : ""}`}
              aria-pressed={selectionMode}
              onClick={() => setSelectionMode((current) => !current)}
            >
              <span className="selection-mode-icon" aria-hidden="true">
                {selectionMode ? "✓" : "○"}
              </span>
              {selectionMode ? "Done selecting" : "Select cards"}
            </button>
            <button
              className="text-button"
              onClick={toggleVisibleSelection}
              disabled={entries.length === 0}
            >
              {allVisibleSelected
                ? "Clear filtered selection"
                : `Select all ${entries.length} filtered`}
            </button>
          </div>
          {selectedEntries.length > 0 && (
            <div className="bulk-actions">
              <span>
                {selectedCopyIds.length} copies · {selectedEntries.length} printings selected
              </span>
              <button
                className="secondary-button bulk-edit-button"
                onClick={() => {
                  setBulkError("");
                  setBulkCondition("");
                  setBulkFinish("");
                  setBulkLanguage("");
                  setBulkLocation("unchanged");
                  setBulkEditOpen(true);
                }}
                disabled={busy || selectedCopyIds.length === 0}
              >
                Edit copies
              </button>
              <button
                className="secondary-button lend-button"
                onClick={() => setLendOpen(true)}
                disabled={busy || selectedCopyIds.length === 0}
              >
                Lend...
              </button>
              <button
                className="secondary-button"
                onClick={() => void handleMarkSelectionForTrade()}
                disabled={busy || selectedCopyIds.length === 0}
              >
                Mark for trade
              </button>
              <button
                className="secondary-button"
                onClick={() => {
                  // A card for each selected copy, on a print list of its own.
                  sendToPrint(selectionPrintItems(selectedEntries), { kind: "collection" });
                  router.push("/print");
                }}
                disabled={busy || selectedEntries.length === 0}
              >
                Print proxies
              </button>
              <button
                className="bulk-delete-button"
                onClick={handleBulkDelete}
                disabled={busy || selectedCopyIds.length === 0}
              >
                Delete copies
              </button>
              <button
                className="text-button clear-selection"
                onClick={() => setSelectedPrintingIds([])}
                disabled={busy}
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {notice && (
          <div className="notice" role="status">
            <span aria-hidden="true">✓</span>
            {notice}
            <button aria-label="Dismiss message" onClick={() => setNotice("")}>
              ×
            </button>
          </div>
        )}
        {pageError && (
          <div className="inline-error page-error" role="alert">
            {pageError}
            <button
              aria-label="Dismiss error"
              onClick={() => setPageError("")}
            >
              ×
            </button>
          </div>
        )}

        {entries.length > 0 ? (
          <>
            <div className={`card-grid${selectionMode ? " selection-mode" : ""}`}>
              {shownEntries.map(({ card, printing }) => (
                <CardTile
                  key={printing.id}
                  card={card}
                  printing={printing}
                  selectionMode={selectionMode}
                  isSelected={selectedPrintingSet.has(printing.id)}
                  locationById={locationById}
                  onOpen={openManageDialog}
                  onToggleSelection={togglePrintingSelection}
                />
              ))}
            </div>
            {shownEntries.length < entries.length && (
              // Comes into reach while scrolling: the next tiles are drawn.
              <div ref={moreTilesRef} className="card-grid-more" aria-hidden="true" />
            )}
          </>
        ) : (
          <div className="empty-state">
            <span className="empty-mark" aria-hidden="true">✳</span>
            <h3>
              {collection.length === 0
                ? "A collection full of possibility"
                : hasActiveSearch
                  ? "No cards match that search"
                  : selectedLocationView === "unassigned"
                    ? "No unassigned copies"
                    : selectedLocationView === "all"
                      ? "No cards match that search"
                      : `No cards in ${activeLocationName}`}
            </h3>
            <p>
              {collection.length
                ? hasActiveSearch
                  ? searchMode === "scryfall"
                    ? "Try another Scryfall query."
                    : "Try a different card name or adjust your filters."
                  : selectedLocationView === "unassigned"
                    ? "All of your copies are already assigned to a location."
                    : selectedLocationView === "all"
                      ? "Try a different card name or adjust your filters."
                      : "Assign copies to this location from the collection or bulk-edit tools."
                : "Start your collection by adding your first card."}
            </p>
            {collection.length === 0 && (
              <button className="primary-button" onClick={openAddDialog}>
                <span aria-hidden="true">+</span>
                Add your first card
              </button>
            )}
          </div>
        )}
      </section>}

      <footer className="page-footer">
        <span>VEXING BAUBLE</span>
        <span>A LITTLE ORDER FOR YOUR MAGIC</span>
      </footer>

      {locationManagerOpen && (
        <Modal
          className="location-manager-modal"
          titleId="location-manager-title"
          eyebrow="ORGANIZE YOUR COPIES"
          title={editingLocationId === null ? "Manage locations" : "Edit location"}
          busy={locationBusy}
          onClose={closeLocationManager}
        >
          {editingLocationId === null ? (
            <>
              <p className="import-description">
                Each copy can belong to one location. Deleting a location keeps
                its cards and moves those copies to Unassigned.
              </p>
              <form
                className="location-create-form"
                onSubmit={handleCreateLocation}
              >
                <div className="location-draft-controls">
                  <label className="field">
                    <span>New location name</span>
                    <input
                      type="text"
                      maxLength={80}
                      autoComplete="off"
                      placeholder="e.g. Trade binder"
                      value={newLocationDraft.name}
                      onChange={(event) =>
                        setNewLocationDraft((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Type</span>
                    <select
                      aria-label="New location type"
                      value={
                        newLocationDraft.kind === "deck"
                          ? "deck"
                          : newLocationDraft.storage_type
                      }
                      onChange={(event) => {
                        const value = event.target.value;
                        setNewLocationDraft((current) =>
                          value === "deck"
                            ? { ...current, kind: "deck" }
                            : {
                                ...current,
                                kind: "storage",
                                storage_type: value as StorageType,
                              }
                        );
                      }}
                    >
                      <optgroup label="Storage">
                        {STORAGE_TYPES.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Deck">
                        <option value="deck">Deck</option>
                      </optgroup>
                    </select>
                  </label>
                  <label className="field location-color-field">
                    <span>Color</span>
                    <input
                      type="color"
                      aria-label="New location color"
                      value={newLocationDraft.color}
                      onChange={(event) =>
                        setNewLocationDraft((current) => ({
                          ...current,
                          color: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
                {newLocationDraft.kind === "deck" && (
                  <label className="field">
                    <span>Format</span>
                    <input
                      type="text"
                      maxLength={40}
                      placeholder="e.g. Commander"
                      value={newLocationDraft.format}
                      onChange={(event) =>
                        setNewLocationDraft((current) => ({
                          ...current,
                          format: event.target.value,
                        }))
                      }
                    />
                  </label>
                )}
                <div className="location-cover-controls">
                  <LocationCoverPreview location={newLocationDraft} />
                  <div>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => openLocationCoverPicker("new")}
                      disabled={locationBusy}
                    >
                      Choose cover art
                    </button>
                    {newLocationDraft.cover_printing_id !== null && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => handleClearLocationCover("new")}
                        disabled={locationBusy}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <button
                  className="primary-button"
                  disabled={locationBusy || !newLocationDraft.name.trim()}
                >
                  {locationBusy ? "Saving..." : "Create location"}
                </button>
              </form>
              <div className="location-manager-list">
                {locations.length === 0 ? (
                  <p className="location-manager-empty">
                    No locations yet. Create one to start organizing copies.
                  </p>
                ) : (
                  locations.map((location) => (
                    <div className="location-manager-row" key={location.id}>
                      <div className="location-row-summary">
                        <span
                          className="location-row-color"
                          style={{ backgroundColor: location.color }}
                        />
                        <span
                          className="location-row-cover"
                          style={{ backgroundColor: `${location.color}30` }}
                        >
                          {location.cover_image_uri && (
                            <Image
                              src={location.cover_image_uri}
                              alt=""
                              width={160}
                              height={72}
                              unoptimized
                            />
                          )}
                        </span>
                        <span className="location-row-copy">
                          <strong>
                            <LocationIcon
                              kind={location.kind}
                              storageType={location.storage_type}
                              color={location.color}
                            />
                            {location.name}
                          </strong>
                          <small>
                            {location.kind === "lent"
                              ? describeLoan(location)
                              : locationTypeLabel(location)}{" "}
                            ·{" "}
                            {location.cover_card_name
                              ? `${location.cover_card_name}${location.cover_set_code ? ` · ${location.cover_set_code.toUpperCase()}` : ""}`
                              : "No cover art selected"}
                          </small>
                        </span>
                      </div>
                      <div className="location-row-actions">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            setEditingLocationId(location.id);
                            setEditingLocationDraft({
                              name: location.name,
                              color: location.color,
                              kind:
                                location.kind === "deck" || location.kind === "lent"
                                  ? location.kind
                                  : "storage",
                              borrower: location.borrower ?? "",
                              lent_at: location.lent_at ?? "",
                              storage_type: location.storage_type ?? "other",
                              format: location.format ?? "",
                              cover_printing_id: location.cover_printing_id,
                              cover_image_uri: location.cover_image_uri,
                              cover_card_name: location.cover_card_name,
                              cover_set_code: location.cover_set_code,
                              cover_collector_number:
                                location.cover_collector_number,
                            });
                            setLocationError("");
                          }}
                          disabled={locationBusy}
                        >
                          Edit location
                        </button>
                        <button
                          type="button"
                          className="text-button danger-text-button"
                          onClick={() => void handleDeleteLocation(location)}
                          disabled={locationBusy}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : editingLocation ? (
            <>
              <button
                type="button"
                className="secondary-button location-editor-back"
                onClick={() => {
                  setEditingLocationId(null);
                  setEditingLocationDraft(emptyLocationDraft);
                  setLocationError("");
                }}
                disabled={locationBusy}
              >
                Back to locations
              </button>
              <form
                className="location-edit-form"
                onSubmit={(event) =>
                  handleSaveLocation(event, editingLocation.id)
                }
              >
                <div className="location-editor-heading">
                  <div>
                    <span className="eyebrow">EDITING LOCATION</span>
                    <strong>{editingLocation.name}</strong>
                  </div>
                  <span
                    className="location-editor-color-chip"
                    style={{
                      backgroundColor: editingLocationDraft.color,
                    }}
                    aria-hidden="true"
                  />
                </div>
                <div className="location-editor-fields">
                  <label className="field">
                    <span>Location name</span>
                    <input
                      type="text"
                      aria-label={`Rename ${editingLocation.name}`}
                      maxLength={80}
                      value={editingLocationDraft.name}
                      onChange={(event) =>
                        setEditingLocationDraft((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                    />
                  </label>
                  {editingLocation.kind === "lent" ? (
                    <>
                      <label className="field">
                        <span>Lent to</span>
                        <input
                          type="text"
                          maxLength={80}
                          value={editingLocationDraft.borrower}
                          onChange={(event) =>
                            setEditingLocationDraft((current) => ({
                              ...current,
                              borrower: event.target.value,
                            }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Since</span>
                        <input
                          type="date"
                          value={editingLocationDraft.lent_at}
                          onChange={(event) =>
                            setEditingLocationDraft((current) => ({
                              ...current,
                              lent_at: event.target.value,
                            }))
                          }
                        />
                      </label>
                    </>
                  ) : editingLocation.kind === "deck" ? (
                    <label className="field">
                      <span>Format</span>
                      <input
                        type="text"
                        maxLength={40}
                        placeholder="e.g. Commander"
                        value={editingLocationDraft.format}
                        onChange={(event) =>
                          setEditingLocationDraft((current) => ({
                            ...current,
                            format: event.target.value,
                          }))
                        }
                      />
                    </label>
                  ) : (
                  <label className="field">
                    <span>Type</span>
                    <select
                      aria-label={`${editingLocation.name} type`}
                      value={editingLocationDraft.storage_type}
                      onChange={(event) =>
                        setEditingLocationDraft((current) => ({
                          ...current,
                          storage_type: event.target.value as StorageType,
                        }))
                      }
                    >
                      {STORAGE_TYPES.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  )}
                  <label className="field location-color-field">
                    <span>Location color</span>
                    <input
                      type="color"
                      aria-label={`${editingLocation.name} color`}
                      value={editingLocationDraft.color}
                      onChange={(event) =>
                        setEditingLocationDraft((current) => ({
                          ...current,
                          color: event.target.value,
                        }))
                      }
                    />
                  </label>
                </div>
                <div className="location-editor-cover">
                  <div className="location-editor-section-heading">
                    <strong>Cover artwork</strong>
                    <span>
                      Used to identify this location in your collection.
                    </span>
                  </div>
                  <div className="location-cover-controls">
                    <LocationCoverPreview location={editingLocationDraft} />
                    <div>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() =>
                          openLocationCoverPicker(editingLocation.id)
                        }
                        disabled={locationBusy}
                      >
                        Choose artwork
                      </button>
                      {editingLocationDraft.cover_printing_id !== null && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() =>
                            handleClearLocationCover(editingLocation.id)
                          }
                          disabled={locationBusy}
                        >
                          Remove cover
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="location-edit-actions">
                  <button
                    className="primary-button"
                    disabled={
                      locationBusy || !editingLocationDraft.name.trim()
                    }
                  >
                    {locationBusy ? "Saving..." : "Save changes"}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      setEditingLocationId(null);
                      setEditingLocationDraft(emptyLocationDraft);
                      setLocationError("");
                    }}
                    disabled={locationBusy}
                  >
                    Cancel
                  </button>
                </div>
              </form>
              {editingLocation.kind === "storage" && (
                <ConvertToDeck
                  key={editingLocation.id}
                  location={editingLocation}
                  locations={locations}
                  copyCount={countCopiesIn(editingLocation.id)}
                  disabled={locationBusy}
                  onConverted={handleConvertedToDeck}
                />
              )}
            </>
          ) : (
            <p className="inline-error" role="alert">
              This location is no longer available.
            </p>
          )}
          {locationError && (
            <p className="inline-error" role="alert">
              {locationError}
            </p>
          )}
          {editingLocationId === null && (
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={closeLocationManager}
                disabled={locationBusy}
              >
                Done
              </button>
            </div>
          )}
        </Modal>
      )}

      {locationCoverPickerOpen && (
        <Modal
          className="location-image-modal"
          backdropClassName="location-cover-backdrop"
          titleId="location-cover-title"
          eyebrow="SELECT A PRINTING"
          title="Choose cover artwork"
          busy={coverPickerBusy}
          onClose={closeLocationCoverPicker}
        >
          <p className="import-description">
            Search for a card, then choose its printing. The location uses
            Scryfall&apos;s artwork-only crop rather than the full card frame.
          </p>
          {!locationImageCard && (
            <>
              <form
                className="location-image-search"
                onSubmit={handleSearchLocationImage}
              >
                <label className="search-field">
                  <span aria-hidden="true" className="search-icon">⌕</span>
                  <input
                    autoFocus
                    aria-label="Search cards for location cover"
                    placeholder="Search card names..."
                    value={locationImageQuery}
                    onChange={(event) =>
                      setLocationImageQuery(event.target.value)
                    }
                  />
                </label>
                <button
                  className="primary-button"
                  disabled={locationImageLoading}
                >
                  {locationImageLoading ? "Searching..." : "Search"}
                </button>
              </form>
              {locationImageResults.length > 0 && (
                <div className="location-image-results">
                  {locationImageResults.map((card) => (
                    <button
                      type="button"
                      className="location-image-result"
                      key={`${card.oracle_id ?? card.id}-${card.id}`}
                      onClick={() => handleSelectLocationImageCard(card)}
                      disabled={coverPickerBusy}
                    >
                      <strong>{card.name}</strong>
                      <span>
                        {card.set_name} · {card.set.toUpperCase()}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {locationImageCard && (
            <div className="location-image-printings-view">
              <button
                type="button"
                className="text-button"
                onClick={returnToLocationImageResults}
                disabled={coverPickerBusy}
              >
                ← Back to search results
              </button>
              <div className="location-image-printings-heading">
                <h3>{locationImageCard.name}</h3>
                <span>
                  {coverPrintings.loading
                    ? "Loading printings..."
                    : `${locationImagePrintings.length} printings`}
                </span>
              </div>
              {!coverPrintings.loading &&
                locationImagePrintings.length === 0 &&
                !coverPickerError && (
                  <p className="search-status">
                    No printings were found in the local catalog.
                  </p>
                )}
              <div className="location-printing-grid">
                {locationImagePrintings.map((printing) => {
                  const artCrop = printing.image_uris?.art_crop;
                  return (
                    <button
                      type="button"
                      className="location-printing-choice"
                      key={printing.printing_id ?? printing.id}
                      onClick={() => handleChooseLocationCover(printing)}
                      disabled={
                        coverPickerBusy ||
                        printing.printing_id === undefined ||
                        !artCrop
                      }
                    >
                      <span className="location-printing-art">
                        {artCrop ? (
                          <Image
                            src={artCrop}
                            alt=""
                            width={488}
                            height={220}
                            unoptimized
                          />
                        ) : (
                          <span>No artwork crop</span>
                        )}
                      </span>
                      <span className="location-printing-meta">
                        <strong>{printing.set_name}</strong>
                        <small>
                          {printing.set.toUpperCase()} · #
                          {printing.collector_number}
                          {printing.released_at
                            ? ` · ${printing.released_at.slice(0, 4)}`
                            : ""}
                        </small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {coverPickerError && (
            <p className="inline-error" role="alert">
              {coverPickerError}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={closeLocationCoverPicker}
              disabled={coverPickerBusy}
            >
              Cancel
            </button>
          </div>
        </Modal>
      )}

      {isImportOpen && (
        <ManaBoxImportDialog
          collection={collection}
          location={importTarget}
          refreshCollection={refreshCollection}
          onClose={() => setIsImportOpen(false)}
          onImported={handleManaBoxImported}
        />
      )}

      {isListImportOpen && (
        <ListImportDialog
          collection={collection}
          locations={locations}
          initialLocationId={activeLocation?.kind === "storage" ? activeLocation.id : null}
          refreshCollection={refreshCollection}
          onClose={() => setIsListImportOpen(false)}
          onImported={handleListImported}
          onDeckCreated={(deckId, message) => {
            setIsListImportOpen(false);
            navigateWithNotice(`location:${deckId}`, message);
          }}
        />
      )}

      {lendOpen && (
        <LendDialog
          copyIds={selectedCopyIds}
          loans={locations.filter((location) => location.kind === "lent")}
          onClose={() => setLendOpen(false)}
          onLent={(loan, copies, joined) => void handleLent(loan, copies, joined)}
        />
      )}

      {isExportOpen && (
        <ExportDialog
          collection={collection}
          locations={locations}
          onClose={() => setIsExportOpen(false)}
        />
      )}

      {bulkEditOpen && (
        <Modal
          className="bulk-edit-modal"
          titleId="bulk-edit-title"
          eyebrow="UPDATE SELECTED COPIES"
          title="Bulk edit"
          busy={busy}
          onClose={() => setBulkEditOpen(false)}
        >
          <p className="import-description">
            Changes apply to {selectedCopyIds.length} copies across{" "}
            {selectedEntries.length} selected printings. Leave a field
            unchanged to keep its current value.
          </p>
          <form className="bulk-edit-form" onSubmit={handleBulkEdit}>
            <label className="field">
              <span>Language</span>
              <input
                type="text"
                placeholder="Leave unchanged"
                value={bulkLanguage}
                onChange={(event) => setBulkLanguage(event.target.value)}
              />
            </label>
            <div className="form-grid">
              <label className="field">
                <span>Condition</span>
                <select
                  value={bulkCondition}
                  onChange={(event) => setBulkCondition(event.target.value)}
                >
                  <option value="">Leave unchanged</option>
                  {conditions.map((condition) => (
                    <option key={condition}>{condition}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Finish</span>
                <select
                  value={bulkFinish}
                  onChange={(event) => setBulkFinish(event.target.value)}
                >
                  <option value="">Leave unchanged</option>
                  {finishes.map((finish) => (
                    <option key={finish}>{finish}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Location</span>
              <select
                value={bulkLocation}
                onChange={(event) => setBulkLocation(event.target.value)}
              >
                <option value="unchanged">Leave unchanged</option>
                <option value="unassigned">Unassigned</option>
                <LocationOptions
                  locations={locations}
                  optionValue={(location) => `location:${location.id}`}
                />
              </select>
            </label>
            {bulkError && <p className="inline-error">{bulkError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setBulkEditOpen(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                className="primary-button"
                disabled={busy || selectedCopyIds.length === 0}
              >
                {busy ? "Saving..." : "Update selected copies"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deckListOpen && (
        <DeckListDialog
          collection={collection}
          locations={locations}
          initialLocationId={activeLocation?.id ?? null}
          onClose={() => setDeckListOpen(false)}
          onAssigned={handleDeckListAssigned}
        />
      )}

      {isAddOpen && (
        <Modal
          className="add-modal"
          titleId="add-title"
          eyebrow="GROW YOUR COLLECTION"
          title="Add a card"
          busy={busy}
          onClose={() => setIsAddOpen(false)}
        >
          <div className="modal-search">
            <label className="search-field">
              <span aria-hidden="true" className="search-icon">⌕</span>
              <input
                autoFocus
                placeholder="Search card names in the local catalog..."
                value={searchQuery}
                onChange={(event) =>
                  handleSearchQueryChange(event.target.value)
                }
              />
            </label>
          </div>

          <div className="add-modal-content">
          <CatalogStatusNotice
            status={catalogStatus}
            onSync={() => void handleCatalogSync()}
          />

          {searchError && <p className="inline-error">{searchError}</p>}

          {searching && catalogStatus?.status === "ready" && (
            <p className="search-status" role="status">
              Searching local catalog...
            </p>
          )}

          {catalogStatus?.status === "ready" &&
            searchQuery.trim().length < 2 &&
            !selectedSearchCard && (
              <p className="search-status">
                Search across{" "}
                {catalogStatus.card_count?.toLocaleString(APP_LOCALE) ?? "all"} local
                card identities.
              </p>
            )}

          {catalogStatus?.status === "ready" &&
            !searching &&
            searchQuery.trim().length >= 2 &&
            searchResults.length === 0 &&
            !selectedSearchCard &&
            !searchError && (
              <p className="search-status">No cards found. Try another name.</p>
            )}

          {searchResults.length > 0 &&
            !selectedSearchCard &&
            !selectedCard && (
            <div className="search-results">
              {searchResults.map((result) => {
                return (
                  <button
                    type="button"
                    className="search-result"
                    key={result.id}
                    onClick={() => handleSelectSearchCard(result)}
                  >
                    <span className="search-result-copy">
                      <strong>{result.name}</strong>
                      <small>Latest printing · {result.set_name}</small>
                      <small>
                        {result.set.toUpperCase()} · #
                        {result.collector_number}
                        {result.released_at
                          ? ` · ${result.released_at.slice(0, 4)}`
                          : ""}
                      </small>
                    </span>
                    <span className="result-arrow" aria-hidden="true">
                      Choose printing →
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {selectedSearchCard && !selectedCard && (
            <section className="printing-picker" aria-label="Choose a printing">
              <div className="printing-picker-header">
                <button
                  type="button"
                  className="text-button"
                  onClick={returnToSearchResults}
                >
                  ← Back to cards
                </button>
                <div>
                  <h3>{selectedSearchCard.name}</h3>
                  <p>
                    {loadingPrintings
                      ? "Loading available printings..."
                      : printingQuery.trim()
                        ? `${visiblePrintings.length} of ${cardPrintings.length} printings · newest first`
                        : `${cardPrintings.length} printings · newest first`}
                  </p>
                </div>
              </div>

              <label className="search-field printing-search-field">
                <span aria-hidden="true" className="search-icon">⌕</span>
                <input
                  type="text"
                  aria-label="Filter available printings"
                  placeholder="Search set, collector number, year, or finish..."
                  value={printingQuery}
                  onChange={(event) => setPrintingQuery(event.target.value)}
                />
                {printingQuery && (
                  <button
                    type="button"
                    className="clear-search"
                    aria-label="Clear printing search"
                    onClick={() => setPrintingQuery("")}
                  >
                    ×
                  </button>
                )}
              </label>

              {loadingPrintings && (
                <p className="search-status" role="status">
                  Loading printings...
                </p>
              )}

              {!loadingPrintings && cardPrintings.length === 0 && !searchError && (
                <p className="search-status">
                  No printings were found for this card.
                </p>
              )}

              {!loadingPrintings &&
                cardPrintings.length > 0 &&
                visiblePrintings.length === 0 && (
                  <p className="search-status">
                    No printings match “{printingQuery.trim()}”.
                  </p>
                )}

              {!loadingPrintings && cardPrintings.length > 0 && (
                <div className="search-results printing-results">
                  {visiblePrintings.map((printing) => {
                    const thumbnail = getScryfallThumbnail(printing);
                    const printingPrices = [
                      {
                        finish: "nonfoil",
                        price: getScryfallCurrentEuroPrice(printing, "Nonfoil"),
                      },
                      {
                        finish: "foil",
                        price: getScryfallCurrentEuroPrice(printing, "Foil"),
                      },
                      {
                        finish: "etched",
                        price: getScryfallCurrentEuroPrice(printing, "Etched"),
                      },
                    ].filter(
                      (entry): entry is { finish: string; price: number } =>
                        entry.price !== null
                    );
                    return (
                      <button
                        type="button"
                        className="search-result printing-result"
                        key={printing.id}
                        onClick={() => selectPrinting(printing)}
                      >
                        <CardImage
                          className="printing-thumbnail"
                          src={thumbnail}
                          size="small"
                          loading="lazy"
                          style={{ width: "100%", height: "auto" }}
                          fallback={
                            <span className="printing-thumbnail-placeholder">
                              Image unavailable
                            </span>
                          }
                        />
                        <span className="search-result-copy">
                          <strong>{printing.set_name}</strong>
                          <small>
                            {printing.set.toUpperCase()} · #
                            {printing.collector_number}
                            {printing.released_at
                              ? ` · ${printing.released_at.slice(0, 4)}`
                              : ""}
                          </small>
                          <small>
                            {printing.finishes?.join(" · ") ?? "Finish unknown"}
                          </small>
                          {printingPrices.length > 0 && (
                            <small>
                              {printingPrices
                                .map(
                                  ({ finish, price }) =>
                                    `${formatCurrency(price)} ${finish}`
                                )
                                .join(" · ")}
                            </small>
                          )}
                        </span>
                        {printing.id === cardPrintings[0]?.id && (
                          <span className="latest-printing-tag">LATEST</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {selectedCard && (
            <form className="selected-card-form" onSubmit={handleAddCard}>
              <div className="selected-card">
                <CardImage
                  src={getScryfallImage(selectedCard)}
                  fallback={<span className="search-result-placeholder">✳</span>}
                />
                <div>
                  <span className="eyebrow">SELECTED PRINTING</span>
                  <strong>{selectedCard.name}</strong>
                  <span>{selectedCard.set_name}</span>
                  <span>
                    {selectedCard.set.toUpperCase()} · #{selectedCard.collector_number}
                  </span>
                </div>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setSelectedCard(null)}
                >
                  Change printing
                </button>
              </div>
              <CopyFields
                draft={addDraft}
                onChange={handleAddDraftChange}
                locations={locations}
              />
              {dialogError && <p className="inline-error">{dialogError}</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setIsAddOpen(false)}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button className="primary-button" disabled={busy}>
                  {busy ? "Adding card..." : "Add to collection"}
                </button>
              </div>
            </form>
          )}
          </div>
        </Modal>
      )}

      {settingsOpen && (
        <Modal
          className="settings-modal"
          titleId="settings-title"
          eyebrow="COLLECTION PREFERENCES"
          title="Collection settings"
          closeLabel="Close settings"
          onClose={() => setSettingsOpen(false)}
        >
          <form className="settings-form" onSubmit={handleSaveSettings}>
            <p className="import-description">
              Choose your preferred play format and set defaults for new
              copies. The purchase date is set to today automatically.
            </p>
            <label className="field">
              <span>Default format</span>
              <select
                value={settingsDraft.format}
                onChange={(event) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    format: event.target.value,
                  })
                }
              >
                <option value={NO_DEFAULT_FORMAT}>No default</option>
                {FORMAT_OPTIONS.map((format) => (
                  <option key={format.value} value={format.value}>
                    {format.label}
                  </option>
                ))}
              </select>
              <small className="field-help">
                Prefills the format when adding a legality filter.
              </small>
            </label>
            <label className="field">
              <span>Default language</span>
              <input
                type="text"
                value={settingsDraft.language}
                onChange={(event) =>
                  setSettingsDraft({
                    ...settingsDraft,
                    language: event.target.value,
                  })
                }
                required
              />
            </label>
            <div className="form-grid">
              <label className="field">
                <span>Default condition</span>
                <select
                  value={settingsDraft.condition}
                  onChange={(event) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      condition: event.target.value,
                    })
                  }
                >
                  {conditions.map((condition) => (
                    <option key={condition}>{condition}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Default finish</span>
                <select
                  value={settingsDraft.finish}
                  onChange={(event) =>
                    setSettingsDraft({
                      ...settingsDraft,
                      finish: event.target.value,
                    })
                  }
                >
                  {finishes.map((finish) => (
                    <option key={finish}>{finish}</option>
                  ))}
                </select>
              </label>
            </div>
            {settingsError && (
              <p className="inline-error" role="alert">
                {settingsError}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setSettingsOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={resetSettingsDraft}
              >
                Use standard defaults
              </button>
              <button className="primary-button">Save defaults</button>
            </div>
          </form>
        </Modal>
      )}

      {activeEntry && (
        <Modal
          className="manage-modal"
          titleId="manage-title"
          eyebrow={
            <>
              {activeEntry.printing.set_code.toUpperCase()} · #
              {activeEntry.printing.collector_number}
            </>
          }
          title={activeEntry.card.name}
          busy={busy}
          onClose={() => setActiveEntry(null)}
        >
          <div className="card-detail-overview">
            <div className="card-detail-art">
              <CardImage
                src={activeEntry.printing.image_uri}
                alt={activeEntry.card.name}
                fallback={<span>{activeEntry.card.name.slice(0, 1)}</span>}
              />
            </div>
            <div className="card-detail-copy">
              <p className="card-detail-type">
                {activeEntry.card.type_line ?? "Magic card"}
              </p>
              <p className="card-detail-printing">
                <strong>{activeEntry.printing.set_code.toUpperCase()}</strong>
                <span>#{activeEntry.printing.collector_number}</span>
                {activeEntry.printing.rarity && (
                  <span>{activeEntry.printing.rarity}</span>
                )}
                {activeEntry.card.mana_cost && (
                  <span>{activeEntry.card.mana_cost}</span>
                )}
              </p>
              {activeEntry.card.oracle_text && (
                <p className="oracle-text">{activeEntry.card.oracle_text}</p>
              )}
              <div className="detail-copy-count">
                <strong>{activeEntry.printing.copies.length}</strong>
                <span>
                  owned{" "}
                  {activeEntry.printing.copies.length === 1 ? "copy" : "copies"}
                </span>
              </div>
            </div>
          </div>
          <PrintingPriceCurve key={activeEntry.printing.id} printingId={activeEntry.printing.id} />
          <PriceAlertsEditor
            key={`alerts-${activeEntry.printing.id}`}
            printing={activeEntry.printing}
            onChanged={alertProps.onChanged}
          />
          <div className="copies-heading">
            <span>OWNED COPIES</span>
            <button
              className="text-button"
              onClick={() => handleQuickAdd()}
              disabled={busy}
            >
              + Add another
            </button>
          </div>
          {dialogError && <p className="inline-error">{dialogError}</p>}
          <div className="copy-list">
            {activeEntry.printing.copies.map((copy, index) => (
              <article className="copy-record" key={copy.id}>
                {editingCopyId === copy.id ? (
                  <form
                    className="copy-edit-form"
                    onSubmit={(event) => handleSaveCopy(event, copy.id)}
                  >
                    <div className="copy-edit-heading">
                      <strong>Copy {index + 1}</strong>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setEditingCopyId(null)}
                      >
                        Cancel edit
                      </button>
                    </div>
                    <CopyFields
                      draft={editDraft}
                      onChange={setEditDraft}
                      locations={locations}
                    />
                    <button className="primary-button" disabled={busy}>
                      {busy ? "Saving..." : "Save changes"}
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="copy-record-top">
                      <span className="copy-index">{String(index + 1).padStart(2, "0")}</span>
                      <div className="copy-tags">
                        <span>{copy.condition}</span>
                        <span>{copy.finish}</span>
                        <span>{copy.language}</span>
                        {copy.for_trade && <span className="copy-tag-trade">For trade</span>}
                        {copy.location_id !== null &&
                          locationById.get(copy.location_id) && (
                            <span
                              className={`copy-tag-location${locationById.get(copy.location_id)?.kind === "lent" ? " lent" : ""}`}
                            >
                              {locationById.get(copy.location_id)?.kind === "lent"
                                ? describeLoan(locationById.get(copy.location_id)!)
                                : locationById.get(copy.location_id)?.name}
                            </span>
                          )}
                      </div>
                      <div className="copy-controls">
                        <button
                          className="icon-button"
                          aria-label={`Edit copy ${index + 1}`}
                          title="Edit copy"
                          onClick={() => {
                            setEditDraft(getCopyDraft(copy));
                            setEditingCopyId(copy.id);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="icon-button"
                          aria-pressed={Boolean(copy.for_trade)}
                          title={copy.for_trade ? "Take it off the trade list" : "Put it on the trade list"}
                          onClick={() => void handleToggleTrade(copy)}
                          disabled={busy}
                        >
                          {copy.for_trade ? "Keep" : "For trade"}
                        </button>
                        <button
                          className="icon-button delete-button"
                          aria-label={`Remove copy ${index + 1}`}
                          title="Remove copy"
                          onClick={() => handleDeleteCopy(copy)}
                          disabled={busy}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                    {(copy.purchase_price || copy.purchase_date || copy.notes) && (
                      <div className="copy-meta">
                        {formatCurrency(copy.purchase_price) && (
                          <span>{formatCurrency(copy.purchase_price)}</span>
                        )}
                        {copy.purchase_date && <span>{copy.purchase_date}</span>}
                        {copy.notes && <span>{copy.notes}</span>}
                      </div>
                    )}
                  </>
                )}
              </article>
            ))}
          </div>
        </Modal>
      )}
        </div>
      </div>
    </main>
  );
}
