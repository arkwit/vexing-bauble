import assert from "node:assert/strict";
import { test } from "node:test";

import type { CardMatch, DeckEntryView, DeckView, Location } from "./actions";
import { summarizeDeck } from "./deck-view";
import {
  deckPrintLines,
  linesToPrintItems,
  readPrintSource,
  selectionPrintItems,
} from "./print-jobs";
import { makeCard, makeCopy, makePrinting, NO_CARD_DATA } from "./test-fixtures";

function entry(id: number, cardId: number, name: string, quantity: number, extra: Partial<DeckEntryView> = {}): DeckEntryView {
  return {
    id, card_id: cardId, oracle_id: `oracle-${cardId}`, card_name: name, mana_cost: null,
    type_line: "Instant", printing_id: null, scryfall_id: null, set_code: null,
    collector_number: null, image_uri: null, quantity, categories: [], ...NO_CARD_DATA, ...extra,
  };
}

const location = (id: number, name: string, kind: string): Location => ({
  id, name, color: "#000000", kind, storage_type: null, format: null, notes: null, borrower: null,
  lent_at: null, cover_printing_id: null, cover_image_uri: null, cover_card_name: null,
  cover_set_code: null, cover_collector_number: null,
});

const DECK = 9;
const BOX = 1;
const LOCATIONS = [location(BOX, "Box", "storage"), location(DECK, "Deck", "deck")];
// One Sol Ring in the deck, one Counterspell in the box; no Black Lotus.
const COLLECTION = [
  makeCard(1, "Sol Ring", [makePrinting(10, "c21", "263", [makeCopy(101, DECK)])]),
  makeCard(2, "Counterspell", [makePrinting(20, "mh2", "267", [makeCopy(102, BOX)])]),
];
const VIEW: DeckView = {
  id: DECK,
  name: "Deck",
  color: "#000000",
  format: "commander",
  notes: null,
  categories: [
    { id: 70, name: "Sideboard", position: 0, counts_in_deck: false, counts_in_price: true },
    { id: 71, name: "Maybeboard", position: 1, counts_in_deck: false, counts_in_price: false },
  ],
  entries: [
    entry(1, 1, "Sol Ring", 2, { printing_id: 10, set_code: "c21", collector_number: "263" }),
    entry(2, 2, "Counterspell", 2),
    entry(3, 4, "Black Lotus", 1),
    entry(4, 4, "Black Lotus", 1, { categories: [{ category_id: 70, is_primary: true }] }),
    // Neither the maybeboard nor basic lands.
    entry(5, 5, "Ancestral Recall", 1, { categories: [{ category_id: 71, is_primary: true }] }),
    entry(6, 6, "Forest", 10, { type_line: "Basic Land — Forest" }),
  ],
  copy_ids: [101],
};

test("a deck's cards to print: those you do not own, or all it lacks", () => {
  const summary = summarizeDeck(VIEW, COLLECTION, LOCATIONS);
  const line = (item: ReturnType<typeof deckPrintLines>[number]) =>
    `${item.quantity} ${item.name}${item.printingId ? ` #${item.printingId}` : ""}`;

  assert.deepEqual(deckPrintLines(summary, VIEW.categories, "not-owned").map(line), [
    "1 Sol Ring #10",
    "1 Counterspell",
    "2 Black Lotus",
  ]);
  assert.deepEqual(deckPrintLines(summary, VIEW.categories, "lacking").map(line), [
    "1 Sol Ring #10",
    "2 Counterspell",
    "2 Black Lotus",
  ]);
});

test("printings for the lines: the listed one, else what the catalog finds", () => {
  const lines = [
    { cardId: 1, name: "Sol Ring", printingId: 10, quantity: 1 },
    { cardId: 2, name: "Counterspell", printingId: null, quantity: 2 },
    { cardId: 4, name: "Black Lotus", printingId: null, quantity: 2 },
  ];
  const found = (printingId: number | null): CardMatch => ({
    card: printingId ? { id: 0, oracle_id: "", name: "", type_line: null, mana_cost: null } : null,
    printing: printingId
      ? { id: printingId, scryfall_id: "", set_code: "", collector_number: "", image_uri: null }
      : null,
    printing_source: printingId ? "owned" : null,
    listed_printing_missing: false,
  });

  // Only the lines without a printing are looked up, in order.
  assert.deepEqual(linesToPrintItems(lines, [found(20), found(null)]), {
    items: [
      { printing_id: 10, quantity: 1 },
      { printing_id: 20, quantity: 2 },
    ],
    unknown: ["Black Lotus"],
  });
});

test("a selection in the collection: one card for each copy", () => {
  assert.deepEqual(
    selectionPrintItems([
      { printing: makePrinting(10, "c21", "263", [makeCopy(1, null), makeCopy(2, BOX)]) },
      { printing: makePrinting(20, "mh2", "267", [makeCopy(3, null)]) },
    ]),
    [
      { printing_id: 10, quantity: 2 },
      { printing_id: 20, quantity: 1 },
    ]
  );
});

test("where the print list came from, as stored", () => {
  assert.deepEqual(readPrintSource(JSON.stringify({ kind: "deck", deckId: 9, deckName: "Hobbit" })), {
    kind: "deck",
    deckId: 9,
    deckName: "Hobbit",
    added: false,
    skipped: [],
  });
  assert.deepEqual(
    readPrintSource(JSON.stringify({ kind: "conflicts", skipped: ["Black Lotus", 3] })),
    { kind: "conflicts", skipped: ["Black Lotus"] }
  );
  assert.equal(readPrintSource(JSON.stringify({ kind: "deck", deckId: "x" })), null);
  assert.equal(readPrintSource("nonsense"), null);
  assert.equal(readPrintSource(null), null);
});
