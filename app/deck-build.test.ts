import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView, Location } from "./actions";
import { gatherCopyIds, pickList, planBuild, PROXY_FINISH } from "./deck-build";
import { makeCard, makeCopy, makePrinting, NO_CARD_DATA } from "./test-fixtures";

function location(id: number, name: string, kind: string, borrower: string | null = null): Location {
  return {
    id, name, color: "#000000", kind, storage_type: null, format: null, notes: null, borrower,
    lent_at: null, cover_printing_id: null, cover_image_uri: null, cover_card_name: null,
    cover_set_code: null, cover_collector_number: null,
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
const TARGET = 9;
const HOBBIT = 30;
const LOAN = 40;
const LOCATIONS = [
  location(BINDER, "Binder", "storage"),
  location(BOX, "Box", "storage"),
  location(TARGET, "Target", "deck"),
  location(HOBBIT, "Hobbit", "deck"),
  location(LOAN, "Lent to Max", "lent", "Max"),
];
const COLLECTION = [
  makeCard(1, "Sol Ring", [
    makePrinting(10, "c21", "263", [makeCopy(102, null), makeCopy(103, HOBBIT)]),
    makePrinting(11, "lea", "269", [makeCopy(101, BINDER)]),
  ]),
  makeCard(2, "Counterspell", [makePrinting(20, "mh2", "267", [makeCopy(104, HOBBIT), makeCopy(105, HOBBIT)])]),
  makeCard(3, "Brainstorm", [makePrinting(30, "ice", "61", [makeCopy(106, LOAN)])]),
  makeCard(5, "Forest", [
    makePrinting(50, "woe", "276", [makeCopy(107, BOX)]),
    makePrinting(51, "m21", "274", [makeCopy(108, BOX)]),
  ]),
  makeCard(6, "Lightning Bolt", [
    makePrinting(60, "lea", "161", [makeCopy(109, TARGET, { finish: PROXY_FINISH }), makeCopy(110, BINDER)]),
  ]),
];
const DECK: DeckView = {
  id: TARGET,
  name: "Target",
  color: "#000000",
  format: "commander",
  notes: null,
  categories: [{ id: 70, name: "Sideboard", position: 0, counts_in_deck: false, counts_in_price: true }],
  entries: [
    entry(1, 1, "Sol Ring", 1, { printing_id: 10, categories: [{ category_id: 70, is_primary: true }] }),
    entry(2, 1, "Sol Ring", 1, { printing_id: 10 }),
    entry(3, 2, "Counterspell", 2),
    entry(4, 3, "Brainstorm", 1),
    entry(5, 4, "Black Lotus", 1),
    entry(6, 5, "Forest", 10, { printing_id: 50, type_line: "Basic Land — Forest" }),
    entry(7, 6, "Lightning Bolt", 1, { printing_id: 60 }),
  ],
  copy_ids: [109],
};
// Hobbit's list asks for one Sol Ring and one Counterspell; it has two
// Counterspells, so it can spare one.
const NEEDS = [
  { deck_id: HOBBIT, card_id: 1, quantity: 1, card_name: "Sol Ring", basic: false },
  { deck_id: HOBBIT, card_id: 2, quantity: 1, card_name: "Counterspell", basic: false },
];

const defaults = (plan: ReturnType<typeof planBuild>) =>
  Object.fromEntries(plan.slots.map((slot) => [slot.id, slot.defaultKey ?? ""]));

test("each missing copy gets the best free source, the main deck before the sideboard", () => {
  const plan = planBuild(DECK, COLLECTION, LOCATIONS, NEEDS);

  assert.deepEqual(
    plan.slots.map((slot) => {
      const source = slot.sources.find((item) => item.key === slot.defaultKey)!;
      return `${slot.row.card_name}: ${source.locationName} ${source.printing.set_code}`;
    }),
    [
      // The preferred printing, though unassigned, before another printing.
      "Sol Ring: Unassigned c21",
      // Another deck: first while it can spare a copy, then not.
      "Counterspell: Hobbit mh2",
      "Counterspell: Hobbit mh2",
      // Basic lands: only a free scanned copy of the preferred printing.
      "Forest: Box woe",
      // The sideboard last: what is left.
      "Sol Ring: Binder lea",
    ]
  );
  assert.deepEqual(plan.landBox, [{ name: "Forest", quantity: 9 }]);
  assert.deepEqual(plan.lent, [{ name: "Brainstorm", quantity: 1, borrowers: ["Max"] }]);
  assert.deepEqual(plan.notOwned, [{ name: "Black Lotus", quantity: 1 }]);
  assert.deepEqual(
    plan.proxySwaps.map((swap) => [swap.cardName, swap.proxyId, swap.copyId, swap.source.locationName]),
    [["Lightning Bolt", 109, 110, "Binder"]]
  );
});

test("the pick list groups by place and says what another deck then lacks", () => {
  const plan = planBuild(DECK, COLLECTION, LOCATIONS, NEEDS);
  const groups = pickList(plan, defaults(plan));

  assert.deepEqual(
    groups.map((group) => [
      group.name,
      group.items.map((item) => `${item.count} ${item.source.card.name}`),
      group.leavesShort,
    ]),
    [
      ["Binder", ["1 Sol Ring"], []],
      ["Box", ["1 Forest"], []],
      ["Unassigned", ["1 Sol Ring"], []],
      ["Hobbit", ["2 Counterspell"], ["Counterspell (1)"]],
    ]
  );

  // Hobbit's Sol Ring for the main deck, one Counterspell less: Hobbit now
  // lacks its Sol Ring, but can spare the one Counterspell.
  const hobbitSolRing = plan.slots[0].sources.find((source) => source.locationName === "Hobbit")!;
  const changed = pickList(plan, { ...defaults(plan), "2:0": hobbitSolRing.key, "3:1": "" });
  assert.deepEqual(
    changed.map((group) => [
      group.name,
      group.items.map((item) => `${item.count} ${item.source.card.name}`),
      group.leavesShort,
    ]),
    [
      ["Binder", ["1 Sol Ring"], []],
      ["Box", ["1 Forest"], []],
      ["Hobbit", ["1 Counterspell", "1 Sol Ring"], ["Sol Ring (1)"]],
    ]
  );
});

test("only ticked items move; a ticked proxy swap brings the real copy and sends the proxy home", () => {
  const plan = planBuild(DECK, COLLECTION, LOCATIONS, NEEDS);
  const groups = pickList(plan, defaults(plan));
  const allItems = groups.flatMap((group) => group.items.map((item) => item.key));

  assert.deepEqual(gatherCopyIds(plan, groups, new Set([...allItems, "swap:109"])), {
    copyIds: [101, 107, 102, 104, 105, 110],
    swapOut: [109],
  });
  // Building in part: only what was found.
  const binder = groups[0].items[0].key;
  assert.deepEqual(gatherCopyIds(plan, groups, new Set([binder])), { copyIds: [101], swapOut: [] });
});
