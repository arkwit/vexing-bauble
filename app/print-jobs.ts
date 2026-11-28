// Print jobs from elsewhere in the app (AP 5.2): which cards a deck, the
// conflicts page or a selection in the collection sends to the print page,
// and where the list came from.
import type { Printing } from "@/types/card";
import type { CardMatch, DeckCategoryView } from "./actions";
import { gathers } from "./deck-build";
import type { DeckRow, DeckSummary } from "./deck-view";
import type { PrintItem } from "./print-sheet";

/** A card to print, before it has a printing for sure. */
export interface PrintLine {
  cardId: number;
  name: string;
  /** The listed printing; null: the one you own most copies of, else the
   * latest. */
  printingId: number | null;
  quantity: number;
}

/**
 * A deck's cards to print, from what building gathers (the maybeboard not),
 * basic lands never: those you do not own anywhere ("not-owned"), or all the
 * deck lacks, also those in storage, other decks or lent out ("lacking").
 * The main deck's first.
 */
export function deckPrintLines(
  summary: DeckSummary,
  categories: DeckCategoryView[],
  which: "not-owned" | "lacking"
): PrintLine[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const counting = (row: DeckRow) => {
    const primary = row.categories.find((item) => item.is_primary);
    return primary ? (byId.get(primary.category_id)?.counts_in_deck ?? true) : true;
  };
  const rows = summary.groups
    .flatMap((group) => group.rows)
    .filter((row) => !row.isBasic && gathers(row, byId))
    .sort((a, b) => Number(counting(b)) - Number(counting(a)));
  const lines = new Map<string, PrintLine>();
  for (const row of rows) {
    const quantity = which === "not-owned" ? row.notOwned : row.quantity - row.inDeck;
    if (quantity <= 0) {
      continue;
    }
    const key = `${row.card_id}:${row.printing_id}`;
    const line = lines.get(key) ?? {
      cardId: row.card_id,
      name: row.card_name,
      printingId: row.printing_id,
      quantity: 0,
    };
    line.quantity += quantity;
    lines.set(key, line);
  }
  return [...lines.values()];
}

/** The print list for lines; `matches` are the catalog's answers for the
 * lines without a printing, in order (resolveCards). */
export function linesToPrintItems(lines: PrintLine[], matches: CardMatch[]) {
  const items: PrintItem[] = [];
  const unknown: string[] = [];
  let next = 0;
  for (const line of lines) {
    const printingId = line.printingId ?? matches[next++]?.printing?.id ?? null;
    if (printingId === null) {
      unknown.push(line.name);
    } else {
      items.push({ printing_id: printingId, quantity: line.quantity });
    }
  }
  return { items, unknown };
}

/** Printings selected in the collection: a card for each copy. */
export function selectionPrintItems(entries: { printing: Printing }[]): PrintItem[] {
  return entries.map(({ printing }) => ({
    printing_id: printing.id,
    quantity: Math.max(1, printing.copies.length),
  }));
}

/** Where the print list came from, and cards the catalog had no printing
 * for. A deck's printed cards can go into it as proxies, once. */
export type PrintOrigin =
  | { kind: "deck"; deckId: number; deckName: string; added: boolean }
  | { kind: "conflicts" }
  | { kind: "collection" };
export type PrintSource = PrintOrigin & { skipped: string[] };

export function readPrintSource(stored: string | null): PrintSource | null {
  try {
    const value = stored ? JSON.parse(stored) : null;
    const skipped: string[] = Array.isArray(value?.skipped)
      ? value.skipped.filter((name: unknown) => typeof name === "string")
      : [];
    if (value?.kind === "deck") {
      return Number.isInteger(value.deckId) && typeof value.deckName === "string"
        ? {
            kind: "deck",
            deckId: value.deckId,
            deckName: value.deckName,
            added: value.added === true,
            skipped,
          }
        : null;
    }
    return value?.kind === "conflicts" || value?.kind === "collection"
      ? { kind: value.kind, skipped }
      : null;
  } catch {
    return null;
  }
}
