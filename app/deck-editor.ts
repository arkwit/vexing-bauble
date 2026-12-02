// Logic behind the deck editor: which printing to suggest, and how a pasted
// list becomes an import (deck-import-dialog.tsx, POST /decks/{id}/import).
import { compareText } from "./locale";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import type { CardMatch, DeckImportInput } from "./actions";
import type { DeckListLine, DeckListText } from "./deck-list";

/** Not a token, emblem or art-series card ("Card // Card"): what belongs in
 * a deck list. As backend/card_names.py, _is_real_card. */
export function isDeckCard(typeLine: string | null | undefined) {
  const types = (typeLine ?? "").split(" — ")[0].split(/\s+/);
  return !(types.includes("Token") || types.includes("Emblem") || types[0] === "Card");
}

/** Owned copies per printing id of the card with this Oracle id. */
export function ownedCounts(collection: Card[], oracleId: string | null | undefined) {
  const counts = new Map<number, number>();
  const card = oracleId ? collection.find((item) => item.oracle_id === oracleId) : undefined;
  for (const printing of card?.printings ?? []) {
    counts.set(printing.id, printing.copies.length);
  }
  return counts;
}

/** The Scryfall id of the printing you own most copies of, if any. */
export function ownedPrintingScryfallId(collection: Card[], oracleId: string | null | undefined) {
  const card = oracleId ? collection.find((item) => item.oracle_id === oracleId) : undefined;
  const best = [...(card?.printings ?? [])]
    .filter((printing) => printing.copies.length > 0)
    .sort((left, right) => right.copies.length - left.copies.length || left.id - right.id)[0];
  return best?.scryfall_id ?? null;
}

export interface PrintingOption {
  printingId: number;
  label: string;
  owned: number;
  printing: ScryfallCard;
}

/** A card's printings for the version picker: owned ones first (most copies
 * first), then the rest newest first. */
export function printingOptions(printings: ScryfallCard[], owned: Map<number, number>) {
  return printings
    .filter((printing) => printing.printing_id !== undefined)
    .map((printing): PrintingOption => {
      const count = owned.get(printing.printing_id!) ?? 0;
      return {
        printingId: printing.printing_id!,
        owned: count,
        printing,
        label: [
          `${printing.set.toUpperCase()} #${printing.collector_number}`,
          printing.set_name,
          count > 0 ? `${count} owned` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    })
    .sort(
      (left, right) =>
        right.owned - left.owned ||
        compareText(right.printing.released_at ?? "", left.printing.released_at ?? "")
    );
}

export interface ImportRow {
  line: DeckListLine;
  match: CardMatch;
}

/** A line the backend would refuse (POST /cards/resolve, /decks/{id}/import),
 * and why: it is left out rather than failing the whole list. */
export interface InvalidLine {
  line: DeckListLine;
  reason: string;
}

/** The backend's limits for one line (backend/schemas.py). */
export const MAX_NAME = 200;
export const MAX_COLLECTOR_NUMBER = 20;
export const MAX_COPIES = 999;
/** Most lines a list may have. */
export const MAX_LINES = 2000;

/** The lines to look up, and those left out with a reason. */
export function checkableLines(lines: DeckListLine[]) {
  const valid: DeckListLine[] = [];
  const invalid: InvalidLine[] = [];
  for (const line of lines) {
    const reason =
      line.name.length > MAX_NAME
        ? `name longer than ${MAX_NAME} characters`
        : line.quantity > MAX_COPIES
          ? `more than ${MAX_COPIES} copies`
          : (line.collectorNumber?.length ?? 0) > MAX_COLLECTOR_NUMBER
            ? "collector number too long"
            : null;
    if (reason) {
      invalid.push({ line, reason });
    } else {
      valid.push(line);
    }
  }
  return { valid, invalid };
}

export interface DeckImportPlan {
  input: DeckImportInput;
  found: ImportRow[];
  /** Lines naming no card of the catalog; left out of the import. */
  notFound: DeckListLine[];
  /** Lines left out before looking them up (see checkableLines). */
  invalid: InvalidLine[];
  /** Found, but in another printing than the one listed. */
  otherPrinting: ImportRow[];
  /** Cards to import... */
  cards: number;
  /** ...of which this many count towards the deck (not Sideboard etc.). */
  counting: number;
}

/** What importing `list` does, given what POST /cards/resolve found for its
 * lines (same order); `invalid` are lines left out before (checkableLines). */
export function planDeckImport(
  list: DeckListText,
  matches: CardMatch[],
  replace: boolean,
  invalid: InvalidLine[] = []
): DeckImportPlan {
  const found: ImportRow[] = [];
  const notFound: DeckListLine[] = [];
  list.lines.forEach((line, index) => {
    const match = matches[index];
    if (match?.card) {
      found.push({ line, match });
    } else {
      notFound.push(line);
    }
  });
  const used = new Set(
    found.flatMap((row) => row.line.categories.map((name) => name.toLocaleLowerCase()))
  );
  const counts = new Map(
    list.categories.map((category) => [category.name.toLocaleLowerCase(), category.countsInDeck])
  );
  const countsInDeck = (line: DeckListLine) =>
    line.categories.length === 0 || (counts.get(line.categories[0].toLocaleLowerCase()) ?? true);
  return {
    input: {
      replace,
      categories: list.categories
        .filter((category) => used.has(category.name.toLocaleLowerCase()))
        .map((category) => ({
          name: category.name,
          counts_in_deck: category.countsInDeck,
          counts_in_price: category.countsInPrice,
        })),
      entries: found.map(({ line, match }) => ({
        card_id: match.card!.id,
        printing_id: match.printing?.id ?? null,
        quantity: line.quantity,
        categories: line.categories,
        // A printing found for a line that named none (or one the catalog
        // lacks): the deck's entry in another printing takes the copies too.
        match_any_printing: match.printing_source !== "listed",
      })),
    },
    found,
    notFound,
    invalid,
    otherPrinting: found.filter((row) => row.match.listed_printing_missing),
    cards: found.reduce((total, row) => total + row.line.quantity, 0),
    counting: found
      .filter((row) => countsInDeck(row.line))
      .reduce((total, row) => total + row.line.quantity, 0),
  };
}
