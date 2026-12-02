// Deck status and conflicts (AP 4.3): which decks are built, and which cards
// several decks want, from what every deck's list asks for (GET /decks/needs)
// and where your copies are. Basic lands never count: not as missing, not as
// a conflict (ROADMAP, Leitprinzip 6).
import { compareText } from "./locale";
import type { Card } from "@/types/card";
import type { DeckNeed, Location } from "./actions";

/**
 * built: no copy missing · incomplete: some of the list's cards are in it,
 * not all · not-built: none (taken apart, or never built).
 */
export interface DeckStatus {
  kind: "built" | "incomplete" | "not-built";
  /** Copies the list asks for, basic lands aside. */
  need: number;
  /** Of those, how many are in the deck. */
  have: number;
  missing: number;
}

/** Copies per location and card. */
function copiesPerPlace(collection: Card[]) {
  const counts = new Map<string, number>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const key = `${copy.location_id}:${card.id}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return counts;
}

/** The status of each deck whose list asks for more than basic lands. */
export function deckStatuses(needs: DeckNeed[], collection: Card[]) {
  const copies = copiesPerPlace(collection);
  const statuses = new Map<number, DeckStatus>();
  for (const need of needs) {
    if (need.basic) {
      continue;
    }
    const status = statuses.get(need.deck_id) ?? { kind: "built", need: 0, have: 0, missing: 0 };
    const have = Math.min(need.quantity, copies.get(`${need.deck_id}:${need.card_id}`) ?? 0);
    status.need += need.quantity;
    status.have += have;
    status.missing += need.quantity - have;
    statuses.set(need.deck_id, status);
  }
  for (const status of statuses.values()) {
    status.kind = status.missing === 0 ? "built" : status.have === 0 ? "not-built" : "incomplete";
  }
  return statuses;
}

export interface ConflictRow {
  cardId: number;
  name: string;
  decks: { deckId: number; name: string; need: number; have: number }[];
  /** All the decks together. */
  need: number;
  /** Copies you have that could be in a deck: lent ones aside. */
  available: number;
  lent: number;
  borrowers: string[];
  /** Copies missing to have all these decks built at once, lent ones
   * included. */
  short: number;
}

export interface ConflictOverview {
  /** Cards in more than one deck's list, those short first. */
  shared: ConflictRow[];
  /** Everything missing to build all decks at once, shared or not, that no
   * lent copy covers: a list to buy or print. */
  shortages: { cardId: number; name: string; quantity: number }[];
  /** Missing copies you only lent out: ask for them back. */
  getBack: { name: string; quantity: number; borrowers: string[] }[];
  missing: number;
}

export function deckConflicts(
  needs: DeckNeed[],
  collection: Card[],
  locations: Location[]
): ConflictOverview {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const copies = copiesPerPlace(collection);
  const owned = new Map<number, { available: number; lent: number; borrowers: string[] }>();
  for (const card of collection) {
    const counts = { available: 0, lent: 0, borrowers: new Set<string>() };
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const location = copy.location_id === null ? undefined : byId.get(copy.location_id);
        if (location?.kind === "lent") {
          counts.lent += 1;
          counts.borrowers.add(location.borrower ?? location.name);
        } else {
          counts.available += 1;
        }
      }
    }
    owned.set(card.id, { ...counts, borrowers: [...counts.borrowers].sort() });
  }

  const rows = new Map<number, ConflictRow>();
  for (const need of needs) {
    if (need.basic) {
      continue;
    }
    const counts = owned.get(need.card_id) ?? { available: 0, lent: 0, borrowers: [] };
    const row = rows.get(need.card_id) ?? {
      cardId: need.card_id,
      name: need.card_name,
      decks: [],
      need: 0,
      ...counts,
      short: 0,
    };
    row.decks.push({
      deckId: need.deck_id,
      name: byId.get(need.deck_id)?.name ?? "A deck",
      need: need.quantity,
      have: copies.get(`${need.deck_id}:${need.card_id}`) ?? 0,
    });
    row.need += need.quantity;
    row.short = Math.max(0, row.need - row.available);
    rows.set(need.card_id, row);
  }

  const all = [...rows.values()].sort((a, b) => compareText(a.name, b.name));
  for (const row of all) {
    row.decks.sort((a, b) => compareText(a.name, b.name));
  }
  const onLoan = (row: ConflictRow) => Math.min(row.short, row.lent);
  return {
    shared: all
      .filter((row) => row.decks.length > 1)
      .sort((a, b) => b.short - a.short || compareText(a.name, b.name)),
    shortages: all
      .filter((row) => row.short - onLoan(row) > 0)
      .map((row) => ({ cardId: row.cardId, name: row.name, quantity: row.short - onLoan(row) })),
    getBack: all
      .filter((row) => onLoan(row) > 0)
      .map((row) => ({ name: row.name, quantity: onLoan(row), borrowers: row.borrowers })),
    missing: all.reduce((total, row) => total + row.short, 0),
  };
}
