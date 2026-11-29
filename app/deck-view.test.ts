import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DeckEntryView, DeckView, Location } from "./actions";
import {
  describeSources,
  isBasicLand,
  statusLabel,
  statusTitle,
  summarizeDeck,
} from "./deck-view";
import { makeCard, makeCopy, makePrinting, NO_CARD_DATA } from "./test-fixtures";

function entry(id: number, cardId: number, quantity: number, extra: Partial<DeckEntryView> = {}): DeckEntryView {
  return {
    id,
    card_id: cardId,
    oracle_id: `oracle-${cardId}`,
    card_name: `Card ${cardId}`,
    mana_cost: null,
    type_line: "Instant",
    printing_id: null,
    scryfall_id: null,
    set_code: null,
    collector_number: null,
    image_uri: null,
    quantity,
    categories: [],
    ...NO_CARD_DATA,
    ...extra,
  };
}

const primary = (categoryId: number) => [{ category_id: categoryId, is_primary: true }];

// Copies 1-3 of card 1 and copy 4 of card 2 are in the deck; copy 5 is not.
const COLLECTION = [
  makeCard(1, "Card 1", [makePrinting(1, "tst", "1", [makeCopy(1, 9), makeCopy(2, 9), makeCopy(3, 9)])]),
  makeCard(2, "Card 2", [makePrinting(2, "tst", "2", [makeCopy(4, 9), makeCopy(5, null)])]),
  makeCard(3, "Swamp", [makePrinting(3, "tst", "3", [])]),
];

function deck(entries: DeckEntryView[]): DeckView {
  return {
    id: 9,
    name: "Deck",
    color: "#000000",
    format: null,
    notes: null,
    categories: [
      { id: 20, name: "Sideboard", position: 1, counts_in_deck: false, counts_in_price: false },
      { id: 10, name: "Removal", position: 0, counts_in_deck: true, counts_in_price: true },
    ],
    entries,
    copy_ids: [1, 2, 3, 4],
  };
}

describe("summarizeDeck", () => {
  test("groups by primary category in deck order, uncategorized last", () => {
    const summary = summarizeDeck(
      deck([
        entry(1, 1, 2, { categories: primary(20) }),
        entry(2, 2, 1),
        entry(3, 1, 1, { categories: [{ category_id: 20, is_primary: false }, ...primary(10)] }),
      ]),
      COLLECTION
    );

    assert.deepEqual(
      summary.groups.map((group) => [group.name, group.quantity, group.rows.map((row) => row.id)]),
      [
        ["Removal", 1, [3]],
        ["Sideboard", 2, [1]],
        ["Uncategorized", 1, [2]],
      ]
    );
  });

  test("empty categories show only when asked for, to drop cards into", () => {
    const entries = [entry(1, 1, 1, { categories: primary(20) })];

    assert.deepEqual(
      summarizeDeck(deck(entries), COLLECTION).groups.map((group) => [group.name, group.categoryId]),
      [["Sideboard", 20]]
    );
    assert.deepEqual(
      summarizeDeck(deck(entries), COLLECTION, [], { keepEmpty: true }).groups.map(
        (group) => [group.name, group.categoryId]
      ),
      [["Removal", 10], ["Sideboard", 20]]
    );
  });

  test("copies in the deck go to entries in list order", () => {
    // Three copies of card 1 for two entries asking for 2 and 2.
    const summary = summarizeDeck(deck([entry(1, 1, 2), entry(2, 1, 2), entry(3, 2, 3)]), COLLECTION);
    const rows = summary.groups.flatMap((group) => group.rows);

    assert.deepEqual(rows.map((row) => row.inDeck), [2, 1, 1]);
    assert.equal(summary.copiesInDeck, 4);
    assert.equal(summary.listed, 7);
    assert.equal(summary.missing, 3);
  });

  test("counting entries get the copies first, wherever they are listed", () => {
    // Three copies of card 1: the sideboard is listed first but gets what is left.
    const summary = summarizeDeck(
      deck([entry(1, 1, 2, { categories: primary(20) }), entry(2, 1, 2)]),
      COLLECTION
    );
    const inDeck = Object.fromEntries(
      summary.groups.flatMap((group) => group.rows).map((row) => [row.id, row.inDeck])
    );

    assert.deepEqual(inDeck, { 1: 1, 2: 2 });
    assert.equal(summary.missing, 0);
  });

  test("a sideboard that counts in price gets copies before a maybeboard", () => {
    const withBoards: DeckView = {
      ...deck([
        // The maybeboard first, as lists sort by name, then by age.
        entry(1, 2, 1, { categories: primary(30) }),
        entry(2, 2, 1, { categories: primary(40) }),
      ]),
      categories: [
        { id: 30, name: "Maybeboard", position: 0, counts_in_deck: false, counts_in_price: false },
        { id: 40, name: "Sideboard", position: 1, counts_in_deck: false, counts_in_price: true },
      ],
    };

    const rows = summarizeDeck(withBoards, COLLECTION).groups.flatMap((group) => group.rows);

    assert.deepEqual(
      rows.map((row) => [row.id, row.inDeck]),
      [[1, 0], [2, 1]]
    );
  });

  test("real copies go to the main deck first; proxies show as such", () => {
    const withProxy: DeckView = {
      ...deck([
        entry(1, 1, 1, { categories: primary(40) }),
        entry(2, 1, 1),
      ]),
      categories: [{ id: 40, name: "Sideboard", position: 1, counts_in_deck: false, counts_in_price: true }],
      copy_ids: [1, 2],
    };
    const collection = [
      makeCard(1, "Card 1", [
        makePrinting(1, "tst", "1", [makeCopy(1, 9, { finish: "Paper/Proxy" }), makeCopy(2, 9)]),
      ]),
    ];

    const rows = summarizeDeck(withProxy, collection).groups.flatMap((group) => group.rows);

    assert.deepEqual(
      rows.map((row) => [row.id, row.inDeck, row.proxies, statusLabel(row), statusTitle(row)]),
      [
        [1, 1, 1, "proxy in deck", "1 of 1 in the deck, a proxy"],
        [2, 1, 0, "in deck", "1 of 1 in the deck"],
      ]
    );
  });

  test("the sideboard counts neither as listed nor as missing", () => {
    const summary = summarizeDeck(deck([entry(1, 2, 4, { categories: primary(20) })]), COLLECTION);

    assert.equal(summary.listed, 0);
    assert.equal(summary.missing, 0);
  });

  test("basic lands are never missing", () => {
    const summary = summarizeDeck(
      deck([entry(1, 3, 30, { card_name: "Swamp", type_line: "Basic Land — Swamp" })]),
      COLLECTION
    );

    assert.equal(summary.listed, 30);
    assert.equal(summary.missing, 0);
    assert.equal(summary.groups[0].rows[0].isBasic, true);
  });
});

describe("where lacking copies could come from", () => {
  const location = (id: number, name: string, kind: string, borrower: string | null = null): Location => ({
    id,
    name,
    color: "#000000",
    kind,
    storage_type: null,
    format: null,
    notes: null,
    borrower,
    lent_at: null,
    cover_printing_id: null,
    cover_image_uri: null,
    cover_card_name: null,
    cover_set_code: null,
    cover_collector_number: null,
  });
  const LOCATIONS = [
    location(9, "Deck", "deck"),
    location(20, "Binder", "storage"),
    location(30, "Hobbit", "deck"),
    location(40, "Lent to Max", "lent", "Max"),
  ];
  // Card 1: two copies in the deck, one each in the binder, another deck and
  // on loan. Card 2: one in the binder, one unassigned.
  const OWNED = [
    makeCard(1, "Card 1", [
      makePrinting(1, "tst", "1", [makeCopy(1, 9), makeCopy(2, 9), makeCopy(3, 20)]),
      makePrinting(2, "tst", "2", [makeCopy(4, 30), makeCopy(5, 40)]),
    ]),
    makeCard(2, "Card 2", [makePrinting(3, "tst", "3", [makeCopy(6, 20), makeCopy(7, null)])]),
    makeCard(3, "Swamp", [makePrinting(4, "tst", "4", [makeCopy(8, 20)])]),
  ];
  const owned = (entries: DeckEntryView[]) =>
    summarizeDeck({ ...deck(entries), copy_ids: [1, 2] }, OWNED, LOCATIONS);
  const rowsOf = (summary: ReturnType<typeof summarizeDeck>) =>
    Object.fromEntries(summary.groups.flatMap((group) => group.rows).map((row) => [row.id, row]));

  test("storage first, then other decks and loans; the rest is not owned", () => {
    const summary = owned([entry(1, 1, 6)]);
    const [row] = summary.groups[0].rows;

    assert.equal(row.status, "missing");
    assert.equal(
      describeSources(row),
      "1 in Binder · 1 in deck Hobbit · 1 lent to Max · 1 not owned"
    );
    assert.deepEqual(
      [summary.missing, summary.available, summary.elsewhere, summary.notOwned],
      [4, 1, 2, 1]
    );
  });

  test("a proxy outside the deck is not a copy you own", () => {
    const collection = [
      makeCard(2, "Card 2", [makePrinting(3, "tst", "3", [makeCopy(6, null, { finish: "Paper/Proxy" })])]),
    ];
    const [row] = summarizeDeck({ ...deck([entry(1, 2, 1)]), copy_ids: [] }, collection, LOCATIONS)
      .groups[0].rows;

    assert.deepEqual([row.status, row.notOwned, describeSources(row)], ["missing", 1, "1 not owned"]);
  });

  test("a proxy in the deck is owned while a real copy is free elsewhere", () => {
    // Card 1: a proxy in the deck, a real one in the binder. Card 2: a proxy
    // only. Card 3: a proxy and a lacking copy; the real one goes to that.
    const proxy = { finish: "Paper/Proxy" };
    const collection = [
      makeCard(1, "Card 1", [makePrinting(1, "tst", "1", [makeCopy(1, 9, proxy), makeCopy(2, 20)])]),
      makeCard(2, "Card 2", [makePrinting(2, "tst", "2", [makeCopy(3, 9, proxy)])]),
      makeCard(3, "Card 3", [makePrinting(4, "tst", "4", [makeCopy(4, 9, proxy), makeCopy(5, 20)])]),
    ];
    const rows = rowsOf(
      summarizeDeck(
        { ...deck([entry(1, 1, 1), entry(2, 2, 1), entry(3, 3, 2)]), copy_ids: [1, 3, 4] },
        collection,
        LOCATIONS
      )
    );

    assert.deepEqual(
      [1, 2, 3].map((id) => [rows[id].proxies, rows[id].ownedProxies, rows[id].notOwned]),
      [[1, 1, 0], [1, 0, 0], [1, 0, 0]]
    );
  });

  test("the main deck gets copies before the sideboard, and statuses say how", () => {
    const rows = rowsOf(
      owned([
        entry(1, 2, 1, { categories: primary(20) }),
        entry(2, 2, 2),
        entry(3, 1, 2),
        entry(4, 1, 2, { categories: primary(10) }),
        entry(5, 3, 10, { type_line: "Basic Land — Swamp" }),
      ])
    );

    assert.deepEqual(
      Object.values(rows).map((row) => [row.id, row.status, describeSources(row), statusLabel(row)]),
      [
        [1, "missing", "1 not owned", "not owned"],
        [2, "available", "1 in Binder · 1 unassigned", "in Binder"],
        [3, "in-deck", "", "in deck"],
        [4, "elsewhere", "1 in Binder · 1 in deck Hobbit", "in Hobbit"],
        [5, "basic", "", "basic land"],
      ]
    );
    assert.equal(statusTitle(rows[4]), "0 of 2 in the deck · 1 in Binder · 1 in deck Hobbit");
    assert.equal(statusTitle(rows[5]), "Basic lands are always available.");
  });
});

test("the Basic supertype makes a basic land, snow and Wastes included", () => {
  assert.equal(isBasicLand("Basic Snow Land — Island"), true);
  assert.equal(isBasicLand("Basic Land"), true);
  assert.equal(isBasicLand("Land — Island Swamp"), false);
  assert.equal(isBasicLand(null), false);
});
