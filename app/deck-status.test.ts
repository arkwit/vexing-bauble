import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckNeed, Location } from "./actions";
import { deckConflicts, deckStatuses } from "./deck-status";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

function location(id: number, name: string, kind: string, borrower: string | null = null): Location {
  return {
    id, name, color: "#000000", kind, storage_type: null, format: null, notes: null,
    borrower, lent_at: null, cover_printing_id: null, cover_image_uri: null,
    cover_card_name: null, cover_set_code: null, cover_collector_number: null,
  };
}

const BOX = 1;
const A = 10;
const B = 11;
const C = 12;
const LOAN = 20;
const LOCATIONS = [
  location(BOX, "Box", "storage"),
  location(A, "Atraxa", "deck"),
  location(B, "Brago", "deck"),
  location(C, "Chulane", "deck"),
  location(LOAN, "Lent to Max", "lent", "Max"),
];
const COLLECTION = [
  makeCard(1, "Sol Ring", [makePrinting(1, "c21", "263", [makeCopy(101, A), makeCopy(102, BOX)])]),
  makeCard(2, "Arcane Signet", [makePrinting(2, "c21", "236", [makeCopy(103, A), makeCopy(104, LOAN)])]),
  // One scanned Forest, though the lists ask for 18.
  makeCard(3, "Forest", [makePrinting(3, "woe", "276", [makeCopy(105, A)])]),
  makeCard(4, "Counterspell", [makePrinting(4, "mh2", "267", [makeCopy(106, B)])]),
];
const need = (deckId: number, cardId: number, name: string, quantity: number, basic = false): DeckNeed => ({
  deck_id: deckId, card_id: cardId, quantity, card_name: name, basic,
});
const NEEDS = [
  need(A, 1, "Sol Ring", 1),
  need(A, 2, "Arcane Signet", 1),
  need(A, 3, "Forest", 10, true),
  need(B, 1, "Sol Ring", 1),
  need(B, 2, "Arcane Signet", 1),
  need(B, 4, "Counterspell", 1),
  need(B, 3, "Forest", 8, true),
  need(C, 4, "Counterspell", 1),
  need(C, 9, "Black Lotus", 1),
];

test("built, incomplete or not built; basic lands never make a deck incomplete", () => {
  const statuses = deckStatuses(NEEDS, COLLECTION);

  assert.deepEqual(Object.fromEntries(statuses), {
    [A]: { kind: "built", need: 2, have: 2, missing: 0 },
    [B]: { kind: "incomplete", need: 3, have: 1, missing: 2 },
    [C]: { kind: "not-built", need: 2, have: 0, missing: 2 },
  });
});

test("conflicts: cards several decks want, and what is missing to build them all", () => {
  const overview = deckConflicts(NEEDS, COLLECTION, LOCATIONS);

  assert.deepEqual(
    overview.shared.map((row) => [
      row.name,
      row.decks.map((deck) => `${deck.name} ${deck.have}/${deck.need}`),
      row.need,
      row.available,
      row.lent,
      row.short,
    ]),
    [
      // A lent copy cannot be in a deck.
      ["Arcane Signet", ["Atraxa 1/1", "Brago 0/1"], 2, 1, 1, 1],
      ["Counterspell", ["Brago 1/1", "Chulane 0/1"], 2, 1, 0, 1],
      ["Sol Ring", ["Atraxa 1/1", "Brago 0/1"], 2, 2, 0, 0],
    ]
  );
  // To buy or print: shared or not, never a basic land, nor a card you only
  // lent out: that one you ask back for.
  assert.deepEqual(overview.shortages, [
    { cardId: 9, name: "Black Lotus", quantity: 1 },
    { cardId: 4, name: "Counterspell", quantity: 1 },
  ]);
  assert.deepEqual(overview.getBack, [{ name: "Arcane Signet", quantity: 1, borrowers: ["Max"] }]);
  assert.equal(overview.missing, 3);
});

test("only what the lent copies cannot cover is to buy", () => {
  const needs = [need(A, 2, "Arcane Signet", 2), need(B, 2, "Arcane Signet", 2)];

  const overview = deckConflicts(needs, COLLECTION, LOCATIONS);

  // Four wanted, one usable, one lent: get one back, buy two.
  assert.deepEqual(overview.getBack, [{ name: "Arcane Signet", quantity: 1, borrowers: ["Max"] }]);
  assert.deepEqual(overview.shortages, [{ cardId: 2, name: "Arcane Signet", quantity: 2 }]);
  assert.equal(overview.missing, 3);
});
