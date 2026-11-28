import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView, Location } from "./actions";
import { PROXY_FINISH } from "./deck-build";
import { planTakeApart, returnMoves, type ReturnPlan } from "./deck-take-apart";
import { makeCard, makeCopy, makePrinting, NO_CARD_DATA } from "./test-fixtures";

function location(id: number, name: string, kind: string): Location {
  return {
    id, name, color: "#000000", kind, storage_type: null, format: null, notes: null,
    borrower: null, lent_at: null, cover_printing_id: null, cover_image_uri: null,
    cover_card_name: null, cover_set_code: null, cover_collector_number: null,
  };
}

function entry(id: number, cardId: number, name: string, quantity: number, extra: Partial<DeckEntryView> = {}): DeckEntryView {
  return {
    id, card_id: cardId, oracle_id: `oracle-${cardId}`, card_name: name, mana_cost: null,
    type_line: "Instant", printing_id: null, scryfall_id: null, set_code: null,
    collector_number: null, image_uri: null, quantity, categories: [], ...NO_CARD_DATA, ...extra,
  };
}

const BINDER = 1;
const BOX = 2;
const DECK_ID = 9;
const HOBBIT = 30;
const LOCATIONS = [
  location(BINDER, "Binder", "storage"),
  location(BOX, "Box", "storage"),
  location(DECK_ID, "Deck", "deck"),
  location(HOBBIT, "Hobbit", "deck"),
];
const inDeck = (id: number, home: number | null, extra = {}) =>
  makeCopy(id, DECK_ID, { home_location_id: home, ...extra });
const COLLECTION = [
  makeCard(1, "Sol Ring", [
    makePrinting(10, "c21", "263", [inDeck(101, BINDER)]),
    makePrinting(11, "lea", "269", [inDeck(102, BOX)]),
  ]),
  makeCard(2, "Counterspell", [makePrinting(20, "mh2", "267", [inDeck(103, null)])]),
  makeCard(3, "Opt", [
    makePrinting(30, "xln", "65", [inDeck(104, BINDER, { finish: PROXY_FINISH }), inDeck(105, BOX)]),
  ]),
  makeCard(4, "Brainstorm", [makePrinting(40, "ice", "61", [inDeck(106, BOX)])]),
  makeCard(5, "Forest", [makePrinting(50, "woe", "276", [inDeck(107, BOX)])]),
  // A home that is a deck is no home.
  makeCard(6, "Island", [makePrinting(60, "woe", "262", [inDeck(108, HOBBIT)])]),
];
const DECK: DeckView = {
  id: DECK_ID,
  name: "Deck",
  color: "#000000",
  format: null,
  notes: null,
  categories: [{ id: 70, name: "Maybeboard", position: 0, counts_in_deck: false, counts_in_price: false }],
  entries: [
    entry(1, 1, "Sol Ring", 1, { printing_id: 10 }),
    entry(2, 2, "Counterspell", 1),
    entry(3, 3, "Opt", 1, { printing_id: 30 }),
    entry(4, 4, "Brainstorm", 1, { categories: [{ category_id: 70, is_primary: true }] }),
    entry(5, 5, "Forest", 10, { printing_id: 50, type_line: "Basic Land — Forest" }),
  ],
  copy_ids: [101, 102, 103, 104, 105, 106, 107, 108],
};

const shape = (plan: ReturnPlan) =>
  plan.groups.map((group) => [
    group.name,
    group.items.map((item) => `${item.card.name} ${item.copyIds.join("+")}${item.proxy ? " proxy" : ""}`),
  ]);

test("taking it all apart: every copy to its home, the rest yours to place", () => {
  const plan = planTakeApart(DECK, COLLECTION, LOCATIONS, "all");

  assert.deepEqual(shape(plan), [
    ["Binder", ["Opt 104 proxy", "Sol Ring 101"]],
    ["Box", ["Brainstorm 106", "Forest 107", "Opt 105", "Sol Ring 102"]],
    ["No home", ["Counterspell 103", "Island 108"]],
  ]);
  assert.equal(plan.copies, 8);
  // Ten Forests listed, one scanned: nine back into the land box.
  assert.deepEqual(plan.landBox, [{ name: "Forest", quantity: 9 }]);
});

test("tidying up returns only what the list no longer needs, proxies and other printings first", () => {
  const plan = planTakeApart(DECK, COLLECTION, LOCATIONS, "tidy");

  assert.deepEqual(shape(plan), [
    ["Binder", ["Opt 104 proxy"]],
    // The maybeboard's Brainstorm and the Sol Ring the list does not prefer.
    ["Box", ["Brainstorm 106", "Sol Ring 102"]],
    // Not in the list at all.
    ["No home", ["Island 108"]],
  ]);
  assert.deepEqual(plan.landBox, []);
});

test("only ticked items move; without a home, where you chose or unassigned", () => {
  const plan = planTakeApart(DECK, COLLECTION, LOCATIONS, "all");
  // A card's copies with different homes are items of their own.
  const keys = (name: string) =>
    plan.groups.flatMap((group) => group.items).filter((item) => item.card.name === name).map((item) => item.key);

  assert.deepEqual(
    returnMoves(plan, new Set([...keys("Sol Ring"), ...keys("Counterspell"), ...keys("Island")]), {
      [keys("Island")[0]]: BOX,
    }),
    [
      { copy_id: 101, location_id: BINDER },
      { copy_id: 102, location_id: BOX },
      { copy_id: 103, location_id: null },
      { copy_id: 108, location_id: BOX },
    ]
  );
});
