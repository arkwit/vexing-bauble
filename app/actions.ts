"use server";

import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import type { StorageType } from "./components/location-icon";
import type { ManaBoxPrintingImport } from "./manabox-csv";
import { olderVersion } from "./collection-updates";

export interface Location {
  id: number;
  name: string;
  color: string;
  /** "storage", "deck" or "lent". */
  kind: string;
  /** Storage locations only. */
  storage_type: StorageType | null;
  /** Decks only, e.g. "commander". */
  format: string | null;
  notes: string | null;
  /** Lent cards only: to whom, since when ("2026-11-20"). */
  borrower: string | null;
  lent_at: string | null;
  cover_printing_id: number | null;
  cover_image_uri: string | null;
  cover_card_name: string | null;
  cover_set_code: string | null;
  cover_collector_number: string | null;
}

export interface LocationInput {
  name: string;
  color: string;
  storage_type: StorageType;
  cover_printing_id: number | null;
  /** Only when creating; a location keeps its kind. */
  kind?: "storage" | "deck" | "lent";
  /** Decks only; left out, it stays as it is. */
  format?: string | null;
  /** Lent cards only; left out, they stay as they are. */
  borrower?: string;
  lent_at?: string;
}

export interface BulkCopyUpdateInput {
  location_id?: number | null;
  condition?: string;
  finish?: string;
  language?: string;
  /** Marked for the trade list (AP 6.3). */
  for_trade?: boolean;
}

export type CardCatalogStatus = {
  status:
    | "missing"
    | "checking"
    | "downloading"
    | "indexing"
    | "ready"
    | "error";
  message: string;
  error?: string;
  refreshing?: boolean;
  updated_at?: string;
  card_count?: number;
  printings_processed?: number;
};

function getBackendUrl() {
  const backendUrl = process.env.BACKEND_URL?.replace(/\/+$/, "");

  if (!backendUrl) {
    throw new Error("BACKEND_URL is not configured.");
  }

  return backendUrl;
}

function formatBackendError(body: string) {
  try {
    const parsed = JSON.parse(body) as {
      detail?: unknown;
      message?: unknown;
    };

    if (typeof parsed.detail === "string") {
      return parsed.detail;
    }

    if (Array.isArray(parsed.detail)) {
      return parsed.detail
        .map((issue) => {
          if (typeof issue !== "object" || issue === null) {
            return "";
          }

          const validationIssue = issue as {
            loc?: unknown;
            msg?: unknown;
          };
          const location = Array.isArray(validationIssue.loc)
            ? validationIssue.loc
                .filter((part) => part !== "body")
                .map(String)
                .join(".")
            : "";
          const message =
            typeof validationIssue.msg === "string"
              ? validationIssue.msg
              : "Invalid value.";

          return location ? `${location}: ${message}` : message;
        })
        .filter(Boolean)
        .join("\n");
    }

    if (typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    return body;
  }

  return body;
}

async function backendResponse(
  path: string,
  init?: RequestInit
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${getBackendUrl()}${path}`, {
      ...init,
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error ? ` ${error.message}` : "";
    throw new Error(
      `Could not reach the collection backend. Confirm it is running and BACKEND_URL is correct.${reason}`
    );
  }

  if (!response.ok) {
    const body = await response.text();
    const details = formatBackendError(body);
    const operation =
      path === "/collection/import" ? "ManaBox import" : "Backend request";
    const message =
      response.status === 404 && path === "/collection/import"
        ? "The running backend does not have the ManaBox import endpoint. Restart the backend so it loads the latest code."
        : details || response.statusText || "Unknown backend error.";

    throw new Error(`${operation} failed (HTTP ${response.status}): ${message}`);
  }
  return response;
}

async function backendFetch<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await backendResponse(path, init);
  // 204 No Content (e.g. deleting a deck entry) has no body to parse.
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json();
}

/** The collection, the locations and the data version both show at least.
 * A page keeps the version and, shown again, reloads both only if
 * getCollectionVersion() differs. */
export type CollectionState = {
  collection: Card[];
  locations: Location[];
  version: string;
};

export async function getCollectionState(): Promise<CollectionState> {
  const [collectionResponse, locationsResponse] = await Promise.all([
    backendResponse("/collection"),
    backendResponse("/locations"),
  ]);
  return {
    collection: await collectionResponse.json(),
    locations: await locationsResponse.json(),
    // Each answer shows its version or newer data. A write can land between
    // the two, so only the older version holds for both.
    version: olderVersion(
      collectionResponse.headers.get("X-Collection-Version") ?? "",
      locationsResponse.headers.get("X-Collection-Version") ?? ""
    ),
  };
}

/** Changes with every change to the database (PERFORMANCE.md, P3). */
export async function getCollectionVersion(): Promise<string> {
  const { version } = await backendFetch<{ version: string }>("/collection/version");
  return version;
}

export async function createLocation(input: LocationInput): Promise<Location> {
  return backendFetch<Location>("/locations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateLocation(
  locationId: number,
  input: LocationInput
): Promise<Location> {
  return backendFetch<Location>(`/locations/${locationId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteLocation(locationId: number): Promise<void> {
  await backendFetch<{ message: string }>(`/locations/${locationId}`, {
    method: "DELETE",
  });
}

export async function searchCardCatalog(
  query: string
): Promise<ScryfallCard[]> {
  const normalizedQuery = query.trim();

  if (!normalizedQuery) {
    throw new Error("Enter a card name.");
  }

  const result = await backendFetch<{ data: ScryfallCard[] }>(
    `/scryfall/search?q=${encodeURIComponent(normalizedQuery)}`
  );

  return result.data;
}

export async function getCardCatalogStatus(): Promise<CardCatalogStatus> {
  return backendFetch<CardCatalogStatus>("/scryfall/catalog/status");
}

export async function startCardCatalogSync(): Promise<CardCatalogStatus> {
  return backendFetch<CardCatalogStatus>("/scryfall/catalog/sync", {
    method: "POST",
  });
}

export async function getCardPrintings(
  oracleId: string
): Promise<ScryfallCard[]> {
  const result = await backendFetch<{ data: ScryfallCard[] }>(
    `/scryfall/printings/${encodeURIComponent(oracleId)}`
  );

  return result.data;
}

export async function importScryfallPrinting(
  scryfallId: string
): Promise<{ message: string; card_id: number; printing: Printing }> {
  return backendFetch(`/scryfall/import/${encodeURIComponent(scryfallId)}`, {
    method: "POST",
  });
}

export interface OwnedCopyInput {
  condition: string;
  finish: string;
  language: string;
  location_id: number | null;
  purchase_price: string | null;
  purchase_date: string | null;
  notes: string | null;
}

export async function createOwnedCopy(
  printingId: number,
  copy: OwnedCopyInput
): Promise<OwnedCopy> {
  return backendFetch(`/printings/${printingId}/copies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ printing_id: printingId, ...copy }),
  });
}

export async function updateOwnedCopy(
  copyId: number,
  copy: OwnedCopyInput
): Promise<OwnedCopy> {
  return backendFetch(`/copies/${copyId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(copy),
  });
}

export async function deleteOwnedCopy(copyId: number): Promise<void> {
  await backendFetch<{ message: string }>(`/copies/${copyId}`, {
    method: "DELETE",
  });
}

export async function updateManyOwnedCopies(
  copyIds: number[],
  updates: BulkCopyUpdateInput
): Promise<OwnedCopy[]> {
  return backendFetch("/copies/bulk", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copy_ids: copyIds, ...updates }),
  });
}

/** Sold or traded away: the copies leave the collection; History brings
 * them back (AP 6.3). */
export async function sellCopies(copyIds: number[]): Promise<{ message: string }> {
  return backendFetch("/copies/sell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copy_ids: copyIds }),
  });
}

/** `reason` explains the deletion in the history, e.g. "no longer in the ManaBox export". */
export async function deleteManyOwnedCopies(
  copyIds: number[],
  reason?: string
): Promise<{ deleted: number }> {
  return backendFetch("/copies/bulk-delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copy_ids: copyIds, reason: reason ?? null }),
  });
}

export interface ActivityEntry {
  id: number;
  /** UTC, e.g. "2026-11-26T19:43:40Z". */
  created_at: string;
  action: "add" | "edit" | "delete" | "import" | "location_delete" | string;
  summary: string;
  copy_count: number;
  undone_at: string | null;
  /** What undoing does, e.g. "Deletes the 3 copies it created." */
  undo_effect: string;
  /** Why it cannot be undone right now; null if it can (or was undone). */
  blocked_by: string | null;
}

export async function getActivity(): Promise<ActivityEntry[]> {
  return backendFetch<ActivityEntry[]>("/activity?limit=100");
}

export async function undoActivity(
  activityId: number
): Promise<{ id: number; summary: string }> {
  return backendFetch(`/activity/${activityId}/undo`, { method: "POST" });
}

export interface CollectionFingerprint {
  copies: number;
  max_copy_id: number | null;
}

/**
 * Creates the given copies. With `expectedCollection`, the backend refuses
 * (HTTP 409) if copies were added or deleted since the import was planned.
 */
export async function importManaBoxCollection(
  printings: ManaBoxPrintingImport[],
  expectedCollection?: CollectionFingerprint,
  /** For the History entry: "Imported … from ManaBox" or "Added … from a list". */
  source: "manabox" | "list" = "manabox"
): Promise<{ message: string; printings: number; copies: number }> {
  return backendFetch("/collection/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      printings,
      expected_collection: expectedCollection ?? null,
      source,
    }),
  });
}

export async function convertLocationToDeck(
  locationId: number,
  input: { format: string | null; home_location_id: number | null }
): Promise<Location> {
  return backendFetch(`/locations/${locationId}/convert-to-deck`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export interface DeckCategoryView {
  id: number;
  name: string;
  position: number;
  counts_in_deck: boolean;
  counts_in_price: boolean;
}

export interface DeckEntryView {
  id: number;
  card_id: number;
  oracle_id: string;
  card_name: string;
  mana_cost: string | null;
  type_line: string | null;
  printing_id: number | null;
  scryfall_id: string | null;
  set_code: string | null;
  collector_number: string | null;
  image_uri: string | null;
  quantity: number;
  /** The primary category first. */
  categories: { category_id: number; is_primary: boolean }[];
  /** For statistics and format checks, from the card catalog. */
  cmc: number | null;
  color_identity: string[];
  /** Colors a land makes, e.g. ["B", "G"]. */
  produced_mana: string[];
  /** Format → "legal", "not_legal", "banned" or "restricted". */
  legalities: Record<string, string>;
  oracle_text: string | null;
  /** One copy in euros; null if unknown. */
  price_eur: number | null;
}

export interface DeckView {
  id: number;
  name: string;
  color: string;
  format: string | null;
  notes: string | null;
  categories: DeckCategoryView[];
  entries: DeckEntryView[];
  /** The copies physically in the deck. */
  copy_ids: number[];
}

export async function getDeck(deckId: number): Promise<DeckView> {
  return backendFetch<DeckView>(`/decks/${deckId}`);
}

/** Copies of a card a deck's list asks for, in the categories building
 * gathers (those that count towards the deck or its price). */
export interface DeckNeed {
  deck_id: number;
  card_id: number;
  quantity: number;
  card_name: string;
  /** A basic land: never missing, never a conflict. */
  basic: boolean;
}

export async function getDeckNeeds(): Promise<DeckNeed[]> {
  return backendFetch<DeckNeed[]>("/decks/needs");
}

/** Puts gathered copies into the deck; `swapOut` leave it for them and go
 * home. One History entry. */
export async function buildDeck(
  deckId: number,
  copyIds: number[],
  swapOut: number[]
): Promise<{ message: string }> {
  return backendFetch(`/decks/${deckId}/build`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copy_ids: copyIds, swap_out: swapOut }),
  });
}

/** Puts copies from the deck back into storage (or unassigned); the deck and
 * its list stay. One History entry. */
export async function takeDeckApart(
  deckId: number,
  copies: { copy_id: number; location_id: number | null }[],
  tidy: boolean
): Promise<{ message: string }> {
  return backendFetch(`/decks/${deckId}/take-apart`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copies, tidy }),
  });
}

export interface DeckEntryInput {
  /** The card by its preferred printing, or by Oracle id without one. */
  scryfall_id?: string;
  oracle_id?: string;
  quantity?: number;
  categories?: { category_id: number; is_primary?: boolean }[];
}

/** Adds a card. The card's entry in the same printing and main category gets
 * the copies (and the categories it lacks); without categories, the
 * printing's entry, an uncategorized one first. Otherwise a new entry. */
export async function addDeckEntry(
  deckId: number,
  input: DeckEntryInput
): Promise<DeckEntryView> {
  return backendFetch(`/decks/${deckId}/entries`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Changes quantity, printing or categories (replacing them all); an entry
 * of the same card, printing and main category merges in. */
export async function updateDeckEntry(
  deckId: number,
  entryId: number,
  input: {
    quantity?: number;
    printing_id?: number | null;
    categories?: { category_id: number; is_primary: boolean }[];
  }
): Promise<DeckEntryView> {
  return backendFetch(`/decks/${deckId}/entries/${entryId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteDeckEntry(deckId: number, entryId: number): Promise<void> {
  await backendFetch(`/decks/${deckId}/entries/${entryId}`, { method: "DELETE" });
}

export interface DeckCategoryInput {
  name: string;
  counts_in_deck: boolean;
  counts_in_price: boolean;
}

export async function addDeckCategory(
  deckId: number,
  input: DeckCategoryInput
): Promise<DeckCategoryView> {
  return backendFetch(`/decks/${deckId}/categories`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Adds the categories the deck lacks, e.g. a template; returns them all. */
export async function addDeckCategories(
  deckId: number,
  categories: DeckCategoryInput[]
): Promise<DeckCategoryView[]> {
  return backendFetch(`/decks/${deckId}/categories/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categories }),
  });
}

/** Renames a category or changes whether it counts. */
export async function updateDeckCategory(
  deckId: number,
  categoryId: number,
  input: Partial<DeckCategoryInput>
): Promise<DeckCategoryView> {
  return backendFetch(`/decks/${deckId}/categories/${categoryId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Sets the order of all the deck's categories. */
export async function orderDeckCategories(
  deckId: number,
  categoryIds: number[]
): Promise<DeckCategoryView[]> {
  return backendFetch(`/decks/${deckId}/categories/order`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category_ids: categoryIds }),
  });
}

/** Deletes a category; its cards stay. It can be undone in History. */
export async function deleteDeckCategory(deckId: number, categoryId: number): Promise<void> {
  await backendFetch(`/decks/${deckId}/categories/${categoryId}`, { method: "DELETE" });
}

export interface CardMatch {
  /** null: no card of that name in the catalog. */
  card: {
    id: number;
    oracle_id: string;
    name: string;
    type_line: string | null;
    mana_cost: string | null;
  } | null;
  printing: ResolvedPrinting | null;
  /** As listed, the one you own most copies of, or the latest. */
  printing_source: "listed" | "owned" | "latest" | null;
  /** The list names a printing the catalog lacks; another stands in (none
   * when strict). */
  listed_printing_missing: boolean;
  /** Strict only: the set holds the card more than once, and the line has
   * no collector number. */
  listed_printing_ambiguous?: boolean;
}

export interface ResolvedPrinting {
  id: number;
  scryfall_id: string;
  set_code: string;
  collector_number: string;
  image_uri: string | null;
  small_image_uri?: string | null;
  set_name?: string | null;
  /** Scryfall's: "nonfoil", "foil", "etched". */
  finishes?: string[];
  eur_price?: string | number | null;
  eur_foil_price?: string | number | null;
  eur_etched_price?: string | number | null;
}

/**
 * The catalog's card (and a printing) for each line of a list, in order.
 * `strict`: only the printing a line names (by set and number, or a set
 * holding the card once); otherwise the one you own most of, or the latest.
 */
export async function resolveCards(
  lines: { name: string; set_code: string | null; collector_number: string | null }[],
  { strict = false }: { strict?: boolean } = {}
): Promise<CardMatch[]> {
  return backendFetch("/cards/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lines, strict }),
  });
}

export interface DeckImportInput {
  /** true: replaces the deck list; false: adds to it. */
  replace: boolean;
  categories: { name: string; counts_in_deck: boolean; counts_in_price: boolean }[];
  entries: {
    card_id: number;
    printing_id: number | null;
    quantity: number;
    /** Names, the primary category first. */
    categories: string[];
    /** The list named no printing: an entry in another printing joins. */
    match_any_printing: boolean;
  }[];
}

/** Imports a list into the deck; it can be undone in History. */
export async function importDeckList(
  deckId: number,
  input: DeckImportInput
): Promise<{ message: string; deck: DeckView }> {
  return backendFetch(`/decks/${deckId}/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export interface DeckFromListInput {
  name: string;
  format: string | null;
  /** Where the copies go when the deck is taken apart; a storage location. */
  home_location_id: number | null;
  categories: DeckImportInput["categories"];
  entries: DeckImportInput["entries"];
  copies: {
    printing_id: number;
    condition: string;
    finish: string;
    language: string;
    purchase_price: string | null;
    purchase_date: string | null;
    quantity: number;
  }[];
}

/** A new deck with the list as its deck list and the copies bought for it
 * inside (a precon); it can be undone in History. */
export async function createDeckFromList(
  input: DeckFromListInput
): Promise<{ message: string; deck: DeckView }> {
  return backendFetch("/decks/from-list", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Lends copies; an open loan to the same person takes them in. */
export async function lendCopies(
  copyIds: number[],
  borrower: string,
  lentAt: string | null
): Promise<Location> {
  return backendFetch("/loans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ copy_ids: copyIds, borrower, lent_at: lentAt }),
  });
}

/** The cards came back: they go home and the loan ends. */
export async function returnLoan(locationId: number): Promise<{ message: string }> {
  return backendFetch(`/locations/${locationId}/return`, { method: "POST" });
}

export interface ProxyFace {
  name: string;
  /** Scryfall's png size, some 300 dpi at the card's real size. */
  image_uri: string;
  /** Scryfall's normal size, for the screen. */
  preview_uri: string;
}

export interface ProxyCard {
  printing_id: number;
  card_id: number;
  oracle_id: string;
  card_name: string;
  set_code: string;
  set_name: string | null;
  collector_number: string;
  /** Two for a double-faced card; none without an image. */
  faces: ProxyFace[];
}

/** Puts printed proxies into a deck as copies ("Paper/Proxy", 0 €); one
 * History entry. */
export async function addProxiesToDeck(
  deckId: number,
  items: { printing_id: number; quantity: number }[]
): Promise<{ message: string }> {
  return backendFetch(`/decks/${deckId}/proxies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  });
}

export interface CollectionValuePoint {
  /** "2026-11-28": the day of the catalog's prices. */
  day: string;
  value: number;
  copies: number;
  /** Copies without a price that day, left out of the value. */
  unpriced: number;
}

/** The collection's value on each day the backend recorded (AP 6.1). */
export async function getCollectionValues(): Promise<CollectionValuePoint[]> {
  return backendFetch("/prices/collection");
}

export interface PricePoint {
  day: string;
  eur: number | null;
  eur_foil: number | null;
  eur_etched: number | null;
}

/** A printing's prices day by day; none for printings never owned. */
export async function getPrintingPrices(printingId: number): Promise<PricePoint[]> {
  return backendFetch(`/prices/printings/${printingId}`);
}

export interface PriceMover {
  printing_id: number;
  card_name: string;
  set_code: string;
  collector_number: string;
  image_uri: string | null;
  finish: string;
  /** Your copies of the printing in this finish. */
  copies: number;
  price_then: number;
  price_now: number;
  /** The change of all those copies together. */
  total_change: number;
  percent: number | null;
}

export interface PriceMovers {
  /** The latest day, and the day compared with (null: none yet). */
  day: string | null;
  since: string | null;
  gainers: PriceMover[];
  losers: PriceMover[];
}

/** What your copies gained and lost over `days`; null (or a short
 * history): since the first day. */
export async function getPriceMovers(days: number | null): Promise<PriceMovers> {
  return backendFetch(days === null ? "/prices/movers" : `/prices/movers?days=${days}`);
}

export type PriceAlertKind = "above" | "below" | "change";

export interface PriceAlert {
  id: number;
  printing_id: number;
  card_name: string;
  set_code: string;
  collector_number: string;
  image_uri: string | null;
  /** "Nonfoil", "Foil" or "Etched". */
  finish: string;
  kind: PriceAlertKind;
  /** Euros for above and below, percent for change. */
  threshold: number;
  /** For change: the price it measures from. */
  reference_price: number | null;
  current_price: number | null;
  created_at: string;
  /** The day of the prices that met it; null: still watching. */
  triggered_day: string | null;
  triggered_price: number | null;
}

/** All price alerts (or a printing's), fired ones first (AP 6.2). */
export async function getPriceAlerts(printingId?: number): Promise<PriceAlert[]> {
  return backendFetch(printingId === undefined ? "/alerts" : `/alerts?printing_id=${printingId}`);
}

export async function addPriceAlert(input: {
  printing_id: number;
  finish: string;
  kind: PriceAlertKind;
  threshold: number;
}): Promise<PriceAlert> {
  return backendFetch("/alerts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** A fired alert watches again, a change from the price now. */
export async function rearmPriceAlert(alertId: number): Promise<PriceAlert> {
  return backendFetch(`/alerts/${alertId}/rearm`, { method: "POST" });
}

export async function deletePriceAlert(alertId: number): Promise<void> {
  await backendFetch(`/alerts/${alertId}`, { method: "DELETE" });
}

/** The printing to print for each card, by its id (not its name): the one
 * you own most copies of, else the latest to play with; null: none. */
export async function chooseProxyPrintings(
  cards: ({ card_id: number } | { oracle_id: string })[]
): Promise<(number | null)[]> {
  return backendFetch("/proxies/printings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cards }),
  });
}

/** What to print for each printing; those the catalog lacks are left out. */
export async function getProxyCards(printingIds: number[]): Promise<ProxyCard[]> {
  return backendFetch("/proxies/cards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ printing_ids: printingIds }),
  });
}
