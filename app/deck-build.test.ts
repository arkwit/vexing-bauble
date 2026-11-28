import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView, Location } from "./actions";
import { gatherCopyIds, openSwaps, pickList, planBuild, PROXY_FINISH } from "./deck-build";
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
  const selections = defaults(plan);
  const groups = pickList(plan, selections);
  const allItems = groups.flatMap((group) => group.items.map((item) => item.key));

  assert.deepEqual(gatherCopyIds(plan, groups, new Set([...allItems, "swap:109"]), selections), {
    copyIds: [101, 107, 102, 104, 105, 110],
    swapOut: [109],
  });
  // Building in part: only what was found.
  const binder = groups[0].items[0].key;
  assert.deepEqual(gatherCopyIds(plan, groups, new Set([binder]), selections), {
    copyIds: [101],
    swapOut: [],
  });
});

// Three Bolts listed, two proxies in the deck; a real Bolt in the Binder
// (preferred printing) and one in the Box (another printing).
const BOLTS = [
  makeCard(6, "Lightning Bolt", [
    makePrinting(60, "lea", "161", [
      makeCopy(201, TARGET, { finish: PROXY_FINISH }),
      makeCopy(202, TARGET, { finish: PROXY_FINISH }),
      makeCopy(203, BINDER),
    ]),
    makePrinting(61, "m10", "146", [makeCopy(204, BOX)]),
  ]),
];
const BOLT_DECK: DeckView = {
  ...DECK,
  entries: [entry(7, 6, "Lightning Bolt", 3, { printing_id: 60 })],
  copy_ids: [201, 202],
};

test("a swap whose copy a slot took since is not run, though still ticked", () => {
  const plan = planBuild(BOLT_DECK, BOLTS, LOCATIONS, []);
  const box = plan.slots[0].sources.find((source) => source.locationName === "Box")!;
  assert.deepEqual(
    [plan.slots[0].defaultKey?.endsWith(`|${BINDER}`), plan.proxySwaps.map((swap) => swap.copyId)],
    [true, [204]]
  );
  assert.deepEqual(openSwaps(plan, defaults(plan)).length, 1);

  // Back in the first step, the slot takes the Box's Bolt.
  const selections = { [plan.slots[0].id]: box.key };
  const groups = pickList(plan, selections);
  const ticked = new Set([box.key, "swap:201"]);

  assert.deepEqual(openSwaps(plan, selections), []);
  assert.deepEqual(gatherCopyIds(plan, groups, ticked, selections), { copyIds: [204], swapOut: [] });
});

test("a free real copy comes before a proxy, even in the preferred printing", () => {
  const collection = [
    makeCard(6, "Lightning Bolt", [
      makePrinting(60, "lea", "161", [makeCopy(301, BINDER, { finish: PROXY_FINISH })]),
      makePrinting(61, "m10", "146", [makeCopy(302, BOX)]),
    ]),
  ];
  const deck = { ...BOLT_DECK, entries: [entry(7, 6, "Lightning Bolt", 1, { printing_id: 60 })], copy_ids: [] };

  const plan = planBuild(deck, collection, LOCATIONS, []);
  const chosen = plan.slots[0].sources.find((source) => source.key === plan.slots[0].defaultKey)!;

  assert.deepEqual([chosen.locationName, chosen.proxy], ["Box", false]);
});

test("a card listed twice shows once in the not owned, lent and land box lists", () => {
  const deck: DeckView = {
    ...DECK,
    entries: [
      entry(1, 4, "Black Lotus", 1),
      entry(2, 4, "Black Lotus", 1, { categories: [{ category_id: 70, is_primary: true }] }),
      entry(3, 3, "Brainstorm", 1),
      entry(4, 3, "Brainstorm", 1, { categories: [{ category_id: 70, is_primary: true }] }),
      entry(5, 5, "Forest", 5, { printing_id: 50, type_line: "Basic Land — Forest" }),
      entry(6, 5, "Forest", 5, { printing_id: 51, type_line: "Basic Land — Forest" }),
    ],
    copy_ids: [],
  };

  const plan = planBuild(deck, COLLECTION, LOCATIONS, NEEDS);

  // The one lent Brainstorm for the main deck; the sideboard's is not owned.
  assert.deepEqual(plan.notOwned, [
    { name: "Black Lotus", quantity: 2 },
    { name: "Brainstorm", quantity: 1 },
  ]);
  assert.deepEqual(plan.lent, [{ name: "Brainstorm", quantity: 1, borrowers: ["Max"] }]);
  // One scanned Forest of each listed printing: 4 + 4 from the land box.
  assert.deepEqual(plan.landBox, [{ name: "Forest", quantity: 8 }]);
});

test("a maybeboard does not take the copy a sideboard needs", () => {
  const deck: DeckView = {
    ...DECK,
    categories: [
      { id: 70, name: "Sideboard", position: 0, counts_in_deck: false, counts_in_price: true },
      { id: 71, name: "Maybeboard", position: 1, counts_in_deck: false, counts_in_price: false },
    ],
    entries: [
      entry(1, 2, "Counterspell", 1, { categories: [{ category_id: 71, is_primary: true }] }),
      entry(2, 2, "Counterspell", 1, { categories: [{ category_id: 70, is_primary: true }] }),
    ],
    copy_ids: [104],
  };

  assert.deepEqual(planBuild(deck, COLLECTION, LOCATIONS, NEEDS).slots, []);
});
