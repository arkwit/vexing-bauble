// Print jobs from elsewhere in the app (AP 5.2): which cards a deck, the
// conflicts page or a selection in the collection sends to the print page,
// and where the list came from.
import type { Card, Printing } from "@/types/card";
import type { DeckCategoryView, ProxyCard } from "./actions";
import { gathers } from "./deck-build";
import type { DeckRow, DeckSummary } from "./deck-view";
import { addToPrintList, sameList, type PrintItem } from "./print-sheet";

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

/** A card on the print list as sent from elsewhere: which card it is, so
 * that it can go into a deck in another printing too. */
export interface SentItem extends PrintItem {
  card_id: number;
}

/** The print list for lines; `chosen` are the printings chosen for the
 * lines without one, in order (POST /proxies/printings). A printing chosen
 * for one line and listed on another is on the list once. */
export function linesToPrintItems(lines: PrintLine[], chosen: (number | null)[]) {
  const items: SentItem[] = [];
  const unknown: string[] = [];
  let next = 0;
  for (const line of lines) {
    const printingId = line.printingId ?? chosen[next++] ?? null;
    if (printingId === null) {
      unknown.push(line.name);
      continue;
    }
    const known = items.find((item) => item.printing_id === printingId);
    if (known) {
      known.quantity += line.quantity;
    } else {
      items.push({ printing_id: printingId, quantity: line.quantity, card_id: line.cardId });
    }
  }
  return { items, unknown };
}

/** Printings selected in the collection: a card for each copy. */
export function selectionPrintItems(entries: { card: Card; printing: Printing }[]): SentItem[] {
  return entries.map(({ card, printing }) => ({
    printing_id: printing.id,
    quantity: Math.max(1, printing.copies.length),
    card_id: card.id,
  }));
}

/**
 * What goes into the deck as proxies once printed: the cards the deck sent
 * that are still on the list (in whatever printing now), as many as it sent;
 * not cards added since, nor printings without an image or no longer in the
 * catalog.
 */
export function deckProxyItems(
  sent: SentItem[],
  list: PrintItem[],
  cards: ReadonlyMap<number, Pick<ProxyCard, "card_id" | "faces">>
): PrintItem[] {
  const wanted = new Map<number, number>();
  for (const item of sent) {
    wanted.set(item.card_id, (wanted.get(item.card_id) ?? 0) + item.quantity);
  }
  const result: PrintItem[] = [];
  for (const item of list) {
    const card = cards.get(item.printing_id);
    const left = card ? (wanted.get(card.card_id) ?? 0) : 0;
    if (!card || card.faces.length === 0 || left === 0) {
      continue;
    }
    const quantity = Math.min(left, item.quantity);
    wanted.set(card.card_id, left - quantity);
    result.push({ printing_id: item.printing_id, quantity });
  }
  return result;
}

/**
 * What is put aside when a new list is sent over `current`: nothing new if
 * the list is as it was sent (it can be sent again), else the list added to
 * what was put aside before, so nothing is ever lost.
 */
export function listToPutAside(
  current: PrintItem[],
  aside: PrintItem[],
  source: PrintSource | null
): PrintItem[] {
  if (current.length === 0 || (source && sameList(current, source.sent))) {
    return aside;
  }
  return addToPrintList(aside, current);
}

/** Where the print list came from, and cards the catalog had no printing
 * for. A deck's printed cards can go into it as proxies, once. */
export type PrintOrigin =
  | { kind: "deck"; deckId: number; deckName: string; added: boolean }
  | { kind: "conflicts" }
  | { kind: "collection" };
export type PrintSource = PrintOrigin & {
  /** Tells one sending from the next. */
  id: number;
  skipped: string[];
  /** The list as sent. */
  sent: SentItem[];
};

export function readPrintSource(stored: string | null): PrintSource | null {
  try {
    const value = stored ? JSON.parse(stored) : null;
    if (!Number.isFinite(value?.id)) {
      return null;
    }
    const common = {
      id: value.id as number,
      skipped: Array.isArray(value.skipped)
        ? value.skipped.filter((name: unknown) => typeof name === "string")
        : [],
      sent: Array.isArray(value.sent)
        ? value.sent.filter(
            (item: unknown): item is SentItem =>
              typeof item === "object" &&
              item !== null &&
              ["printing_id", "quantity", "card_id"].every((field) =>
                Number.isInteger((item as Record<string, unknown>)[field])
              )
          )
        : [],
    };
    if (value.kind === "deck") {
      return Number.isInteger(value.deckId) && typeof value.deckName === "string"
        ? {
            kind: "deck",
            deckId: value.deckId,
            deckName: value.deckName,
            added: value.added === true,
            ...common,
          }
        : null;
    }
    return value.kind === "conflicts" || value.kind === "collection"
      ? { kind: value.kind, ...common }
      : null;
  } catch {
    return null;
  }
}
