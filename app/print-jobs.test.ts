import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView, Location, ProxyCard } from "./actions";
import { summarizeDeck } from "./deck-view";
import {
  deckPrintLines,
  deckProxyItems,
  linesToPrintItems,
  listToPutAside,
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

test("printings for the lines: the listed one, else the one chosen for the card", () => {
  const lines = [
    { cardId: 1, name: "Sol Ring", printingId: 10, quantity: 1 },
    { cardId: 2, name: "Counterspell", printingId: null, quantity: 2 },
    { cardId: 4, name: "Black Lotus", printingId: null, quantity: 2 },
  ];

  // Only the lines without a printing are looked up, in order.
  assert.deepEqual(linesToPrintItems(lines, [20, null]), {
    items: [
      { printing_id: 10, quantity: 1, card_id: 1 },
      { printing_id: 20, quantity: 2, card_id: 2 },
    ],
    unknown: ["Black Lotus"],
  });
});

test("a printing chosen for one line and listed on another is on the list once", () => {
  // 4 Bolts in the main deck in any printing, 1 LEA Bolt in the sideboard.
  const lines = [
    { cardId: 6, name: "Lightning Bolt", printingId: null, quantity: 3 },
    { cardId: 6, name: "Lightning Bolt", printingId: 60, quantity: 1 },
  ];

  assert.deepEqual(linesToPrintItems(lines, [60]).items, [{ printing_id: 60, quantity: 4, card_id: 6 }]);
});

test("a selection in the collection: one card for each copy", () => {
  assert.deepEqual(
    selectionPrintItems([
      { card: makeCard(1, "Sol Ring", []), printing: makePrinting(10, "c21", "263", [makeCopy(1, null), makeCopy(2, BOX)]) },
      { card: makeCard(2, "Counterspell", []), printing: makePrinting(20, "mh2", "267", [makeCopy(3, null)]) },
    ]),
    [
      { printing_id: 10, quantity: 2, card_id: 1 },
      { printing_id: 20, quantity: 1, card_id: 2 },
    ]
  );
});

function proxy(printingId: number, cardId: number, faces = 1): ProxyCard {
  return {
    printing_id: printingId, card_id: cardId, oracle_id: `oracle-${cardId}`, card_name: `Card ${cardId}`,
    set_code: "tst", set_name: null, collector_number: String(printingId),
    faces: Array.from({ length: faces }, () => ({ name: "", image_uri: "", preview_uri: "" })),
  };
}

test("into the deck go only the cards it sent, as many as it sent", () => {
  const sent = [
    { printing_id: 10, quantity: 2, card_id: 1 },
    { printing_id: 40, quantity: 1, card_id: 4 },
    { printing_id: 50, quantity: 1, card_id: 5 },
  ];
  // Card 1 in another printing and one more; card 4 gone from the catalog;
  // card 5 without an image; card 9 added by hand.
  const list = [
    { printing_id: 11, quantity: 3 },
    { printing_id: 40, quantity: 1 },
    { printing_id: 50, quantity: 1 },
    { printing_id: 90, quantity: 2 },
  ];
  const cards = new Map([
    [11, proxy(11, 1)],
    [50, proxy(50, 5, 0)],
    [90, proxy(90, 9)],
  ]);

  assert.deepEqual(deckProxyItems(sent, list, cards), [{ printing_id: 11, quantity: 2 }]);
});

test("a list is put aside, unless it is as it was sent; nothing put aside is lost", () => {
  const handMade = [{ printing_id: 1, quantity: 30 }];
  const deckA = [{ printing_id: 2, quantity: 1, card_id: 2 }];
  const sourceA = { kind: "deck" as const, deckId: 9, deckName: "A", added: false, id: 1, skipped: [], sent: deckA };

  // Deck A sent over a hand-made list: that is put aside.
  const aside = listToPutAside(handMade, [], null);
  assert.deepEqual(aside, handMade);
  // Deck B sent over deck A's list as it came: it can be sent again, so
  // the hand-made list stays the one put aside.
  assert.deepEqual(listToPutAside([{ printing_id: 2, quantity: 1 }], aside, sourceA), handMade);
  // Deck A's list with a card added: put aside too, with what was there.
  assert.deepEqual(
    listToPutAside([{ printing_id: 2, quantity: 1 }, { printing_id: 3, quantity: 1 }], aside, sourceA),
    [
      { printing_id: 1, quantity: 30 },
      { printing_id: 2, quantity: 1 },
      { printing_id: 3, quantity: 1 },
    ]
  );
});

test("where the print list came from, as stored", () => {
  const sent = [{ printing_id: 10, quantity: 1, card_id: 1 }];
  assert.deepEqual(
    readPrintSource(JSON.stringify({ kind: "deck", deckId: 9, deckName: "Hobbit", id: 5, sent })),
    { kind: "deck", deckId: 9, deckName: "Hobbit", added: false, id: 5, skipped: [], sent }
  );
  assert.deepEqual(
    readPrintSource(JSON.stringify({ kind: "conflicts", id: 6, skipped: ["Black Lotus", 3], sent: [{ printing_id: "x" }] })),
    { kind: "conflicts", id: 6, skipped: ["Black Lotus"], sent: [] }
  );
  assert.equal(readPrintSource(JSON.stringify({ kind: "deck", deckId: "x" })), null);
  assert.equal(readPrintSource("nonsense"), null);
  assert.equal(readPrintSource(null), null);
});
