// What a deck page shows: the deck list grouped by primary category, and how
// much of each entry is physically in the deck.
import type { Card } from "@/types/card";
import type { DeckEntryView, DeckView } from "./actions";

export interface DeckRow extends DeckEntryView {
  /** Copies of this card in the deck: given to the entries that count towards
   * the deck first, then to Sideboard and the like, each in list order. */
  inDeck: number;
  /** Basic lands never count as missing (ROADMAP, Leitprinzip 6). */
  isBasic: boolean;
}

export interface DeckGroup {
  key: string;
  name: string;
  countsInDeck: boolean;
  quantity: number;
  rows: DeckRow[];
}

export interface DeckSummary {
  groups: DeckGroup[];
  /** Cards in the list that count towards the deck (not Sideboard etc.). */
  listed: number;
  /** Copies physically in the deck. */
  copiesInDeck: number;
  /** Counting, non-basic cards the deck still lacks. */
  missing: number;
}

export function isBasicLand(typeLine: string | null | undefined) {
  return /\bBasic\b/.test(typeLine ?? "");
}

export function summarizeDeck(deck: DeckView, collection: Card[]): DeckSummary {
  const inDeck = new Set(deck.copy_ids);
  const copiesByCard = new Map<number, number>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (inDeck.has(copy.id)) {
          copiesByCard.set(card.id, (copiesByCard.get(card.id) ?? 0) + 1);
        }
      }
    }
  }

  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const groups = new Map<string, DeckGroup>(
    [...deck.categories]
      .sort((left, right) => left.position - right.position)
      .map((category) => [
        `category:${category.id}`,
        {
          key: `category:${category.id}`,
          name: category.name,
          countsInDeck: category.counts_in_deck,
          quantity: 0,
          rows: [],
        },
      ])
  );
  const uncategorized: DeckGroup = {
    key: "uncategorized",
    name: "Uncategorized",
    countsInDeck: true,
    quantity: 0,
    rows: [],
  };

  const primaryOf = (entry: DeckEntryView) =>
    entry.categories.find((item) => item.is_primary);
  const countsInDeck = (entry: DeckEntryView) => {
    const primary = primaryOf(entry);
    return primary
      ? (categories.get(primary.category_id)?.counts_in_deck ?? true)
      : true;
  };

  // A sideboard listed first must not take the main deck's copies.
  const given = new Map<number, number>();
  for (const counting of [true, false]) {
    for (const entry of deck.entries) {
      if (countsInDeck(entry) === counting) {
        const available = copiesByCard.get(entry.card_id) ?? 0;
        const taken = Math.min(available, entry.quantity);
        copiesByCard.set(entry.card_id, available - taken);
        given.set(entry.id, taken);
      }
    }
  }

  let listed = 0;
  let missing = 0;
  for (const entry of deck.entries) {
    const row: DeckRow = {
      ...entry,
      inDeck: given.get(entry.id) ?? 0,
      isBasic: isBasicLand(entry.type_line),
    };

    const primary = primaryOf(entry);
    const group =
      (primary && groups.get(`category:${primary.category_id}`)) || uncategorized;
    group.rows.push(row);
    group.quantity += entry.quantity;

    if (countsInDeck(entry)) {
      listed += entry.quantity;
      if (!row.isBasic) {
        missing += entry.quantity - row.inDeck;
      }
    }
  }

  return {
    groups: [...groups.values(), uncategorized].filter((group) => group.rows.length > 0),
    listed,
    copiesInDeck: deck.copy_ids.length,
    missing,
  };
}
