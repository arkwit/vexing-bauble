import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckEntryView, DeckView } from "./actions";
import { deckFileName, deckListText, deckTextByCategory } from "./deck-export";
import { readDeckList } from "./deck-list";
import { NO_CARD_DATA } from "./test-fixtures";

function entry(
  id: number,
  name: string,
  quantity: number,
  printing: [string, string] | null,
  categoryIds: number[] = []
): DeckEntryView {
  return {
    id,
    card_id: id,
    oracle_id: `oracle-${id}`,
    card_name: name,
    mana_cost: null,
    type_line: null,
    printing_id: printing ? id : null,
    scryfall_id: null,
    set_code: printing?.[0] ?? null,
    collector_number: printing?.[1] ?? null,
    image_uri: null,
    quantity,
    categories: categoryIds.map((categoryId, index) => ({
      category_id: categoryId,
      is_primary: index === 0,
    })),
    ...NO_CARD_DATA,
  };
}

const DECK: DeckView = {
  id: 9,
  name: "Atraxa: Superfriends?",
  color: "#000000",
  format: "commander",
  notes: null,
  categories: [
    { id: 3, name: "Sideboard", position: 2, counts_in_deck: false, counts_in_price: false },
    { id: 1, name: "Commander", position: 0, counts_in_deck: true, counts_in_price: true },
    { id: 2, name: "Ramp", position: 1, counts_in_deck: true, counts_in_price: true },
    { id: 4, name: "Maybeboard", position: 3, counts_in_deck: false, counts_in_price: false },
  ],
  entries: [
    entry(1, "Lightning Bolt", 2, ["lea", "161"]),
    entry(2, "Sol Ring", 1, ["c21", "263"], [2, 3]),
    entry(3, "Atraxa, Praetors' Voice", 1, ["2x2", "190"], [1]),
    entry(4, "Opt", 1, ["xln", "65"], [3]),
    entry(5, "Lightning Bolt", 1, ["m10", "146"]),
    entry(6, "Lightning Greaves", 1, ["c21", "252"], [4]),
  ],
  copy_ids: [],
};

test("with printings, in Arena's sections", () => {
  assert.equal(
    deckListText(DECK, "printings"),
    [
      "Commander",
      "1 Atraxa, Praetors' Voice (2X2) 190",
      "",
      "Deck",
      "2 Lightning Bolt (LEA) 161",
      "1 Lightning Bolt (M10) 146",
      "1 Sol Ring (C21) 263",
      "",
      "Sideboard",
      "1 Opt (XLN) 65",
      "",
      "Maybeboard",
      "1 Lightning Greaves (C21) 252",
      "",
    ].join("\n")
  );
});

test("names only merge the printings of a card; a plain deck needs no heading", () => {
  assert.equal(
    deckListText({ ...DECK, entries: [DECK.entries[0], DECK.entries[4]] }, "names"),
    "3 Lightning Bolt\n"
  );
  assert.equal(deckListText({ ...DECK, entries: [] }, "names"), "");
});

test("Archidekt's format keeps every category and reads back in", () => {
  const text = deckListText(DECK, "archidekt");

  assert.equal(
    text,
    [
      "1x Atraxa, Praetors' Voice (2x2) 190 [Commander{top}]",
      "1x Sol Ring (c21) 263 [Ramp,Sideboard{noDeck}{noPrice}]",
      "1x Opt (xln) 65 [Sideboard{noDeck}{noPrice}]",
      "1x Lightning Greaves (c21) 252 [Maybeboard{noDeck}{noPrice}]",
      "2x Lightning Bolt (lea) 161",
      "1x Lightning Bolt (m10) 146",
      "",
    ].join("\n")
  );
  const { lines, categories } = readDeckList(text);
  assert.deepEqual(
    lines.map((line) => [line.quantity, line.name, line.setCode, line.categories]),
    [
      [1, "Atraxa, Praetors' Voice", "2x2", ["Commander"]],
      [1, "Sol Ring", "c21", ["Ramp", "Sideboard"]],
      [1, "Opt", "xln", ["Sideboard"]],
      [1, "Lightning Greaves", "c21", ["Maybeboard"]],
      [2, "Lightning Bolt", "lea", []],
      [1, "Lightning Bolt", "m10", []],
    ]
  );
  assert.deepEqual(
    categories.map((category) => [category.name, category.countsInDeck, category.countsInPrice]),
    [
      ["Commander", true, true],
      ["Ramp", true, true],
      ["Sideboard", false, false],
      ["Maybeboard", false, false],
    ]
  );
});

test("the Text view groups by main category in deck order", () => {
  assert.equal(
    deckTextByCategory(DECK),
    [
      "Commander (1)",
      "1 Atraxa, Praetors' Voice",
      "",
      "Ramp (1)",
      "1 Sol Ring",
      "",
      "Sideboard (1, not counted)",
      "1 Opt",
      "",
      "Maybeboard (1, not counted)",
      "1 Lightning Greaves",
      "",
      "Uncategorized (3)",
      "2 Lightning Bolt",
      "1 Lightning Bolt",
    ].join("\n")
  );
});

test("file names leave out what Windows refuses", () => {
  assert.equal(deckFileName(DECK.name), "Atraxa Superfriends.txt");
  assert.equal(deckFileName("///"), "Deck.txt");
});
