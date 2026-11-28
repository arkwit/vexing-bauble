import assert from "node:assert/strict";
import { test } from "node:test";

import type { ScryfallCard } from "@/types/scryfall";
import type { CardMatch } from "./actions";
import {
  checkableLines,
  isDeckCard,
  ownedCounts,
  ownedPrintingScryfallId,
  planDeckImport,
  printingOptions,
} from "./deck-editor";
import { readDeckList } from "./deck-list";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

const COLLECTION = [
  makeCard(1, "Lightning Bolt", [
    makePrinting(10, "lea", "161", [makeCopy(1, null)]),
    makePrinting(11, "m10", "146", [makeCopy(2, null), makeCopy(3, 5)]),
  ]),
];

function printing(id: number, set: string, releasedAt: string): ScryfallCard {
  return {
    printing_id: id,
    id: `scryfall-${id}`,
    name: "Lightning Bolt",
    set,
    set_name: set.toUpperCase(),
    collector_number: String(id),
    rarity: "common",
    released_at: releasedAt,
  };
}

test("owned printings come first, the most copies first, then the newest", () => {
  const options = printingOptions(
    [
      printing(10, "lea", "1993-08-05"),
      printing(12, "2x2", "2022-07-08"),
      printing(11, "m10", "2009-07-17"),
      printing(13, "sta", "2021-04-23"),
    ],
    ownedCounts(COLLECTION, "oracle-1")
  );

  assert.deepEqual(
    options.map((option) => option.label),
    ["M10 #11 · M10 · 2 owned", "LEA #10 · LEA · 1 owned", "2X2 #12 · 2X2", "STA #13 · STA"]
  );
  assert.equal(ownedPrintingScryfallId(COLLECTION, "oracle-1"), "scryfall-11");
  assert.equal(ownedPrintingScryfallId(COLLECTION, "oracle-unknown"), null);
});

test("lines the backend would refuse are left out with a reason, not the whole list", () => {
  const { lines } = readDeckList(
    [
      "4 Lightning Bolt",
      `This deck was built for a long night of games with friends and is meant to be ${"very ".repeat(30)}fun.`,
      "1000 Island",
      "1 Sol Ring (c21) 263-with-a-collector-number-far-too-long",
    ].join("\n")
  );

  const { valid, invalid } = checkableLines(lines);

  assert.deepEqual(valid.map((line) => line.name), ["Lightning Bolt"]);
  assert.deepEqual(
    invalid.map((item) => item.reason),
    ["name longer than 200 characters", "more than 999 copies", "collector number too long"]
  );
});

test("tokens, emblems and art cards stay out of deck lists", () => {
  assert.deepEqual(
    [
      "Legendary Creature — Phyrexian Angel Horror",
      "Instant // Instant",
      "Card // Card",
      "Token Creature — Elemental",
      "Emblem — Ajani",
      null,
    ].map(isDeckCard),
    [true, true, false, false, false, true]
  );
});

test("an import plan leaves out unknown cards and categories nobody uses", () => {
  const list = readDeckList(
    [
      "1x Sol Ring (c99) 1 [Ramp]",
      "2x Lightning Bolt [Burn,Instants]",
      "1x Not A Card [Maybeboard{noDeck}{noPrice}]",
      "1x Opt [Sideboard]",
    ].join("\n")
  );
  const card = (id: number, name: string) => ({
    id,
    oracle_id: `oracle-${id}`,
    name,
    type_line: null,
    mana_cost: null,
  });
  const matches: CardMatch[] = [
    {
      card: card(7, "Sol Ring"),
      printing: { id: 70, scryfall_id: "s", set_code: "c21", collector_number: "263", image_uri: null },
      printing_source: "latest",
      listed_printing_missing: true,
    },
    { card: card(1, "Lightning Bolt"), printing: null, printing_source: null, listed_printing_missing: false },
    { card: null, printing: null, printing_source: null, listed_printing_missing: false },
    { card: card(3, "Opt"), printing: null, printing_source: null, listed_printing_missing: false },
  ];

  const plan = planDeckImport(list, matches, true);

  assert.deepEqual(plan.input, {
    replace: true,
    categories: [
      { name: "Ramp", counts_in_deck: true, counts_in_price: true },
      { name: "Burn", counts_in_deck: true, counts_in_price: true },
      { name: "Instants", counts_in_deck: true, counts_in_price: true },
      { name: "Sideboard", counts_in_deck: false, counts_in_price: false },
    ],
    // Printings the list did not name (or the catalog lacks) may join the
    // deck's entry of the card in another one.
    entries: [
      { card_id: 7, printing_id: 70, quantity: 1, categories: ["Ramp"], match_any_printing: true },
      { card_id: 1, printing_id: null, quantity: 2, categories: ["Burn", "Instants"], match_any_printing: true },
      { card_id: 3, printing_id: null, quantity: 1, categories: ["Sideboard"], match_any_printing: true },
    ],
  });
  assert.deepEqual([plan.cards, plan.counting], [4, 3]);
  assert.deepEqual(plan.notFound.map((line) => line.name), ["Not A Card"]);
  assert.deepEqual(plan.otherPrinting.map((row) => row.line.name), ["Sol Ring"]);
});
