// Adding copies from a pasted list (AP 7.1): which lines are complete, the
// changes for all lines at once, and what goes to POST /collection/import.
//
// Nothing is guessed. A line names its printing (set and number, or a set
// holding the card once), or the user picks one; language and condition are
// always picked. Only the finish follows the list: "*F*" is foil, "*E*"
// etched, nothing nonfoil, as Moxfield and Archidekt mark every foil.

import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import type { CardMatch, DeckFromListInput, ResolvedPrinting } from "./actions";
import type { DeckListCategory, DeckListLine } from "./deck-list";
import { isBasicLand } from "./deck-view";
import type { ManaBoxPrintingImport } from "./manabox-csv";

export const CONDITIONS = [
  "Near Mint",
  "Lightly Played",
  "Moderately Played",
  "Heavily Played",
  "Damaged",
];

export const FINISHES = ["Nonfoil", "Foil", "Etched"] as const;
export type Finish = (typeof FINISHES)[number];

/** The names the app stores (manabox-csv.ts), the common ones first. */
export const LANGUAGES = [
  "English",
  "German",
  "French",
  "Italian",
  "Spanish",
  "Portuguese",
  "Japanese",
  "Korean",
  "Russian",
  "Simplified Chinese",
  "Traditional Chinese",
  "Phyrexian",
  "Arabic",
  "Hebrew",
  "Latin",
  "Ancient Greek",
  "Sanskrit",
];

const SCRYFALL_FINISH: Record<Finish, string> = {
  Nonfoil: "nonfoil",
  Foil: "foil",
  Etched: "etched",
};

/** A printing as the dialog shows and imports it. */
export interface ListPrinting {
  id: number;
  scryfallId: string;
  setCode: string;
  setName: string | null;
  collectorNumber: string;
  imageUri: string | null;
  smallImageUri: string | null;
  /** Scryfall's: "nonfoil", "foil", "etched"; empty if unknown. */
  finishes: string[];
  prices: Record<Finish, number | null>;
}

export interface ListCard {
  id: number;
  oracleId: string;
  name: string;
  typeLine: string | null;
}

/** Why a line has no printing, or kept its own when a set was applied. */
export type PrintingNote =
  | { kind: "no-set" }
  | { kind: "missing"; setCode: string; collectorNumber: string | null }
  | { kind: "ambiguous"; setCode: string }
  | { kind: "not-in-set"; setCode: string }
  | { kind: "several-in-set"; setCode: string };

export interface ListRow {
  id: string;
  line: DeckListLine;
  card: ListCard | null;
  printing: ListPrinting | null;
  printingNote: PrintingNote | null;
  quantity: number;
  /** Chosen by the user; null: as listed (see effectiveFinish). */
  finish: Finish | null;
  language: string | null;
  condition: string | null;
  selected: boolean;
}

export type RowIssue = "card" | "printing" | "finish" | "language" | "condition" | "quantity";

export const MAX_QUANTITY = 999;

function price(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function fromResolved(printing: ResolvedPrinting): ListPrinting {
  return {
    id: printing.id,
    scryfallId: printing.scryfall_id,
    setCode: printing.set_code,
    setName: printing.set_name ?? null,
    collectorNumber: printing.collector_number,
    imageUri: printing.image_uri,
    smallImageUri: printing.small_image_uri ?? null,
    finishes: printing.finishes ?? [],
    prices: {
      Nonfoil: price(printing.eur_price),
      Foil: price(printing.eur_foil_price),
      Etched: price(printing.eur_etched_price),
    },
  };
}

/** A printing from the catalog's list of a card's printings; null without
 * its id in the local catalog. */
export function fromCatalog(card: ScryfallCard): ListPrinting | null {
  if (card.printing_id === undefined) {
    return null;
  }
  return {
    id: card.printing_id,
    scryfallId: card.id,
    setCode: card.set,
    setName: card.set_name || null,
    collectorNumber: card.collector_number,
    imageUri: card.image_uris?.normal ?? null,
    smallImageUri: card.image_uris?.small ?? null,
    finishes: card.finishes ?? [],
    prices: {
      Nonfoil: price(card.prices?.eur),
      Foil: price(card.prices?.eur_foil),
      Etched: price(card.prices?.eur_etched),
    },
  };
}

/** The finishes a printing comes in; all of them if the catalog does not say. */
export function availableFinishes(printing: ListPrinting | null): Finish[] {
  if (!printing || printing.finishes.length === 0) {
    return [...FINISHES];
  }
  return FINISHES.filter((finish) => printing.finishes.includes(SCRYFALL_FINISH[finish]));
}

/** The row's finish: chosen, else as listed, else nonfoil, else the
 * printing's only finish; null if that leaves a choice to make. */
export function effectiveFinish(row: ListRow): Finish | null {
  if (row.finish) {
    return row.finish;
  }
  if (row.line.finish) {
    return row.line.finish;
  }
  const available = availableFinishes(row.printing);
  if (available.includes("Nonfoil")) {
    return "Nonfoil";
  }
  return available.length === 1 ? available[0] : null;
}

/** Why a line is left out unless the user picks it: basic lands (most are
 * not kept as copies, ROADMAP principle 6), tokens and the maybeboard. */
export function skipReason(line: DeckListLine, card: ListCard | null) {
  const category = line.categories[0]?.toLocaleLowerCase();
  if (category === "maybeboard" || category === "considering") {
    return "maybeboard";
  }
  if (category === "tokens" || /\bToken\b/.test(card?.typeLine ?? "")) {
    return "token";
  }
  if (card && isBasicLand(card.typeLine)) {
    return "basic land";
  }
  return null;
}

function noteFor(line: DeckListLine, match: CardMatch | undefined): PrintingNote | null {
  if (match?.printing) {
    return null;
  }
  if (!line.setCode) {
    return { kind: "no-set" };
  }
  if (match?.listed_printing_ambiguous) {
    return { kind: "ambiguous", setCode: line.setCode };
  }
  return { kind: "missing", setCode: line.setCode, collectorNumber: line.collectorNumber };
}

export function cardFromMatch(match: CardMatch | undefined): ListCard | null {
  return match?.card
    ? {
        id: match.card.id,
        oracleId: match.card.oracle_id,
        name: match.card.name,
        typeLine: match.card.type_line,
      }
    : null;
}

/** One row per line, with what a strict POST /cards/resolve found for it
 * (same order). Language and condition start empty. */
export function buildRows(lines: DeckListLine[], matches: CardMatch[]): ListRow[] {
  return lines.map((line, index) => {
    const match = matches[index];
    const card = cardFromMatch(match);
    return {
      id: `row-${index}`,
      line,
      card,
      printing: match?.printing ? fromResolved(match.printing) : null,
      printingNote: noteFor(line, match),
      quantity: line.quantity,
      finish: null,
      language: null,
      condition: null,
      selected: skipReason(line, card) === null,
    };
  });
}

/** What is still missing in a row; nothing for rows left out. */
export function rowIssues(row: ListRow): RowIssue[] {
  if (!row.selected) {
    return [];
  }
  const issues: RowIssue[] = [];
  if (!row.card) {
    issues.push("card");
  }
  if (!row.printing) {
    issues.push("printing");
  }
  const finish = effectiveFinish(row);
  if (row.printing && (!finish || !availableFinishes(row.printing).includes(finish))) {
    issues.push("finish");
  }
  if (!row.language) {
    issues.push("language");
  }
  if (!row.condition) {
    issues.push("condition");
  }
  if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > MAX_QUANTITY) {
    issues.push("quantity");
  }
  return issues;
}

/** Sets one field in every row. */
export function applyToAll(
  rows: ListRow[],
  field: "language" | "condition" | "finish",
  value: string | null
): ListRow[] {
  return rows.map((row) => ({ ...row, [field]: value }));
}

/**
 * Applies "Set for all": `matches` is a strict lookup of every row's card in
 * that set (same order, null for rows without a card). Rows whose card is in
 * the set once take that printing. If the set has the card several times, a
 * printing from that set stays; any other is dropped, so the user picks one
 * of the set's. Cards not in the set keep their printing and say so.
 */
export function applySet(
  rows: ListRow[],
  setCode: string,
  matches: (CardMatch | null)[]
): ListRow[] {
  const code = setCode.trim().toLocaleLowerCase();
  return rows.map((row, index) => {
    const match = matches[index];
    if (!row.card || !match) {
      return row;
    }
    if (match.printing) {
      return { ...row, printing: fromResolved(match.printing), printingNote: null };
    }
    if (match.listed_printing_ambiguous) {
      return row.printing?.setCode.toLocaleLowerCase() === code
        ? { ...row, printingNote: null }
        : { ...row, printing: null, printingNote: { kind: "several-in-set", setCode: code } };
    }
    return { ...row, printingNote: { kind: "not-in-set", setCode: code } };
  });
}

/** The market price of one copy in the row's finish. */
export function copyValue(row: ListRow) {
  const finish = effectiveFinish(row);
  return row.printing && finish ? row.printing.prices[finish] : null;
}

/** Copies owned per card (Oracle ID), for "2 owned" next to a row. */
export function ownedCounts(collection: Card[]) {
  return new Map(
    collection.map((card) => [
      card.oracle_id,
      card.printings.reduce((total, printing) => total + printing.copies.length, 0),
    ])
  );
}

/**
 * Splits a total price (in cents) over the copies of the rows by their market
 * value, or evenly if none has one; the cents add up to the total exactly.
 * Returns each row's prices per copy, in cents.
 */
export function distributePrice(rows: ListRow[], totalCents: number): Map<string, number[]> {
  const copies = rows.flatMap((row) =>
    Array.from({ length: row.quantity }, () => ({ rowId: row.id, weight: copyValue(row) ?? 0 }))
  );
  const result = new Map<string, number[]>(rows.map((row) => [row.id, []]));
  if (copies.length === 0) {
    return result;
  }
  const totalWeight = copies.reduce((total, copy) => total + copy.weight, 0);
  const shares = copies.map((copy) =>
    totalWeight > 0 ? (totalCents * copy.weight) / totalWeight : totalCents / copies.length
  );
  const cents = shares.map(Math.floor);
  let left = totalCents - cents.reduce((total, value) => total + value, 0);
  // The cents left over go to the largest remainders, the first on a tie.
  const order = shares
    .map((share, index) => ({ index, remainder: share - Math.floor(share) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) {
      break;
    }
    cents[index] += 1;
    left -= 1;
  }
  copies.forEach((copy, index) => result.get(copy.rowId)!.push(cents[index]));
  return result;
}

export interface ImportOptions {
  locationId: number | null;
  /** "YYYY-MM-DD" or empty. */
  purchaseDate: string;
  /** For all copies together, in cents; null: none given. */
  totalPriceCents: number | null;
}

interface CopyGroup {
  printing: ListPrinting;
  condition: string;
  finish: string;
  language: string;
  purchase_price: string | null;
  purchase_date: string | null;
  quantity: number;
}

/** The copies of the selected rows, alike ones together; throws if a
 * selected row is incomplete. */
function copyGroups(rows: ListRow[], options: Omit<ImportOptions, "locationId">): CopyGroup[] {
  const selected = rows.filter((row) => row.selected);
  if (selected.some((row) => rowIssues(row).length > 0)) {
    throw new Error("Complete every line first.");
  }
  const prices =
    options.totalPriceCents === null ? null : distributePrice(selected, options.totalPriceCents);
  const groups: CopyGroup[] = [];
  for (const row of selected) {
    const rowPrices = prices?.get(row.id) ?? Array.from({ length: row.quantity }, () => null);
    for (const cents of rowPrices) {
      const values = {
        printing: row.printing!,
        condition: row.condition!,
        finish: effectiveFinish(row)!,
        language: row.language!,
        purchase_price: cents === null ? null : (cents / 100).toFixed(2),
        purchase_date: options.purchaseDate || null,
      };
      const same = groups.find(
        (group) =>
          group.printing.id === values.printing.id &&
          group.condition === values.condition &&
          group.finish === values.finish &&
          group.language === values.language &&
          group.purchase_price === values.purchase_price
      );
      if (same) {
        same.quantity += 1;
      } else {
        groups.push({ ...values, quantity: 1 });
      }
    }
  }
  return groups;
}

/** The copies of the selected rows for POST /collection/import; throws if
 * a selected row is incomplete. */
export function importPayload(rows: ListRow[], options: ImportOptions): ManaBoxPrintingImport[] {
  const printings = new Map<string, ManaBoxPrintingImport>();
  for (const { printing, quantity, ...values } of copyGroups(rows, options)) {
    const item = printings.get(printing.scryfallId) ?? {
      scryfall_id: printing.scryfallId,
      copies: [],
    };
    printings.set(printing.scryfallId, item);
    item.copies.push({ ...values, notes: null, location_id: options.locationId, quantity });
  }
  return [...printings.values()];
}

/**
 * A new deck from the list (AP 7.2), for POST /decks/from-list. Its list
 * holds every line with a card, the ones left out too (basic lands, the
 * maybeboard), in their categories; only the selected rows become copies,
 * which go into the deck and call `homeLocationId` home.
 */
export function deckFromList(
  rows: ListRow[],
  categories: DeckListCategory[],
  options: Omit<ImportOptions, "locationId"> & {
    name: string;
    format: string;
    homeLocationId: number | null;
  }
): DeckFromListInput {
  const listed = rows.filter((row) => row.card);
  const used = new Set(
    listed.flatMap((row) => row.line.categories.map((name) => name.toLocaleLowerCase()))
  );
  return {
    name: options.name.trim(),
    format: options.format.trim() || null,
    home_location_id: options.homeLocationId,
    categories: categories
      .filter((category) => used.has(category.name.toLocaleLowerCase()))
      .map((category) => ({
        name: category.name,
        counts_in_deck: category.countsInDeck,
        counts_in_price: category.countsInPrice,
      })),
    entries: listed.map((row) => ({
      card_id: row.card!.id,
      printing_id: row.printing?.id ?? null,
      quantity: Math.min(Math.max(Math.trunc(row.quantity) || 1, 1), MAX_QUANTITY),
      categories: row.line.categories,
      match_any_printing: row.printing === null,
    })),
    copies: copyGroups(rows, options).map(({ printing, ...values }) => ({
      printing_id: printing.id,
      ...values,
    })),
  };
}

/** Whether the list makes a Commander deck: it has a Commander section. */
export function hasCommander(categories: DeckListCategory[]) {
  return categories.some((category) => category.name.toLocaleLowerCase() === "commander");
}

/** "C21 #263". */
export function printingLabel(printing: ListPrinting) {
  return `${printing.setCode.toUpperCase()} #${printing.collectorNumber}`;
}
