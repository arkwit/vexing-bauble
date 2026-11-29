import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView } from "./actions";
import { deckStats, manaSymbols } from "./deck-stats";
import { summarizeDeck } from "./deck-view";
import { makeCard, makeCopy, makePrinting, NO_CARD_DATA } from "./test-fixtures";

function entry(id: number, name: string, quantity: number, extra: Partial<DeckEntryView>): DeckEntryView {
  return {
    id,
    card_id: id,
    oracle_id: `oracle-${id}`,
    card_name: name,
    mana_cost: null,
    type_line: null,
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

const DECK: DeckView = {
  id: 9,
  name: "Deck",
  color: "#000000",
  format: "commander",
  notes: null,
  categories: [
    { id: 3, name: "Sideboard", position: 0, counts_in_deck: false, counts_in_price: false },
  ],
  entries: [
    entry(1, "Sol Ring", 1, { cmc: 1, mana_cost: "{1}", type_line: "Artifact", price_eur: 1.5 }),
    entry(2, "Fire // Ice", 2, {
      cmc: 4, mana_cost: "{1}{R} // {1}{U}", type_line: "Instant // Instant", price_eur: 0.5,
    }),
    entry(3, "Command Tower", 1, {
      type_line: "Land", produced_mana: ["B", "G", "R", "U", "W"], price_eur: 0.2,
    }),
    entry(4, "Forest", 10, {
      type_line: "Basic Land — Forest", produced_mana: ["G"], price_eur: 0.1,
    }),
    entry(5, "Atraxa, Praetors' Voice", 1, {
      cmc: 4, mana_cost: "{G}{W}{U}{B}", type_line: "Legendary Creature — Phyrexian Angel Horror",
    }),
    entry(6, "Opt", 1, {
      cmc: 1, mana_cost: "{U}", type_line: "Instant", price_eur: 0.2,
      categories: [{ category_id: 3, is_primary: true }],
    }),
    entry(7, "Myr Retriever", 1, { cmc: 2, mana_cost: "{2}", type_line: "Artifact Creature — Myr", price_eur: 0.3 }),
  ],
  copy_ids: [],
};
// You own Sol Ring and Myr Retriever, nothing else.
const COLLECTION = [
  makeCard(1, "Sol Ring", [makePrinting(1, "tst", "1", [makeCopy(1, null)])]),
  makeCard(7, "Myr Retriever", [makePrinting(7, "tst", "7", [makeCopy(2, null)])]),
];

test("curve, colors and types count the cards that count towards the deck", () => {
  const stats = deckStats(summarizeDeck(DECK, COLLECTION), DECK.categories);

  assert.deepEqual(
    stats.curve.map((bar) => `${bar.label}:${bar.count}`),
    ["0:0", "1:1", "2:1", "3:0", "4:3", "5:0", "6:0", "7+:0"]
  );
  assert.equal(stats.averageManaValue, 3);
  assert.deepEqual(stats.pips, { W: 1, U: 3, B: 1, R: 2, G: 1, C: 0 });
  assert.deepEqual(stats.landColors, { W: 1, U: 1, B: 1, R: 1, G: 11, C: 0 });
  assert.equal(stats.lands, 11);
  assert.deepEqual(
    Object.fromEntries(stats.types.map((item) => [item.type, item.count])),
    { Land: 11, Instant: 2, Creature: 2, Artifact: 2 }
  );
  assert.equal(stats.types[0].type, "Land");
});

test("price and ownership: basic lands are owned and never in the price of what is missing", () => {
  const { price, ownership } = deckStats(summarizeDeck(DECK, COLLECTION), DECK.categories);

  assert.deepEqual(
    { total: Number(price.total.toFixed(2)), notOwned: Number(price.notOwned.toFixed(2)), unpriced: price.unpriced },
    { total: 4, notOwned: 1.2, unpriced: 1 }
  );
  assert.deepEqual(ownership, { listed: 16, owned: 12, proxies: 0, notOwned: 4, share: 0.75 });
});

test("proxies in the deck are not owned, and priced apart", () => {
  const deck: DeckView = {
    ...DECK,
    entries: [
      entry(1, "Sol Ring", 1, { type_line: "Artifact", price_eur: 1.5 }),
      entry(7, "Myr Retriever", 1, { type_line: "Artifact Creature", price_eur: 0.3 }),
      entry(8, "Opt", 1, { type_line: "Instant", price_eur: 0.2 }),
    ],
    copy_ids: [1, 2],
  };
  const collection = [
    makeCard(1, "Sol Ring", [makePrinting(1, "tst", "1", [makeCopy(1, 9)])]),
    makeCard(7, "Myr Retriever", [makePrinting(7, "tst", "7", [makeCopy(2, 9, { finish: "Paper/Proxy" })])]),
  ];

  const { price, ownership } = deckStats(summarizeDeck(deck, collection), deck.categories);

  assert.deepEqual(ownership, { listed: 3, owned: 1, proxies: 1, notOwned: 1, share: 1 / 3 });
  assert.deepEqual([price.proxies, price.notOwned], [0.3, 0.2]);
});

test("a proxy for a card you own elsewhere is owned; basic land proxies are never priced", () => {
  const deck: DeckView = {
    ...DECK,
    entries: [
      entry(1, "Sol Ring", 1, { type_line: "Artifact", price_eur: 1.5 }),
      entry(4, "Forest", 2, { type_line: "Basic Land — Forest", price_eur: 0.1 }),
    ],
    copy_ids: [1, 3, 4],
  };
  const proxy = { finish: "Paper/Proxy" };
  const collection = [
    // A proxy Sol Ring in the deck, the real one unassigned.
    makeCard(1, "Sol Ring", [makePrinting(1, "tst", "1", [makeCopy(1, 9, proxy), makeCopy(2, null)])]),
    makeCard(4, "Forest", [makePrinting(4, "tst", "4", [makeCopy(3, 9, proxy), makeCopy(4, 9, proxy)])]),
  ];

  const { price, ownership } = deckStats(summarizeDeck(deck, collection), deck.categories);

  assert.deepEqual(ownership, { listed: 3, owned: 3, proxies: 0, notOwned: 0, share: 1 });
  assert.equal(price.proxies, 0);
});

test("what you lack in the deck and what you lack beside it are priced apart", () => {
  // A constructed sideboard: not in the deck, but in the price.
  const deck: DeckView = {
    ...DECK,
    categories: [{ id: 3, name: "Sideboard", position: 0, counts_in_deck: false, counts_in_price: true }],
    entries: [
      entry(2, "Fire // Ice", 2, { cmc: 4, type_line: "Instant // Instant", price_eur: 2.5 }),
      entry(6, "Opt", 3, {
        type_line: "Instant", price_eur: 20, categories: [{ category_id: 3, is_primary: true }],
      }),
    ],
  };

  const { price, ownership } = deckStats(summarizeDeck(deck, COLLECTION), deck.categories);

  assert.equal(ownership.notOwned, 2);
  assert.deepEqual(
    [price.notOwned, price.notOwnedBeside, price.notOwnedBesideCards],
    [5, 60, 3]
  );
});

test("mana symbols: hybrid counts for both colors, Phyrexian for its color", () => {
  assert.deepEqual(manaSymbols("{2}{W/U}{G/P}{C}{X}"), ["W", "U", "G", "C"]);
  assert.deepEqual(manaSymbols(null), []);
});
