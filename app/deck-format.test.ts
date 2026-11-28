import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckCategoryView, DeckEntryView } from "./actions";
import { checkFormat, copyLimit, rulesFor } from "./deck-format";
import { NO_CARD_DATA } from "./test-fixtures";

let nextId = 1;
function card(
  name: string,
  quantity: number,
  extra: Partial<DeckEntryView> & { category?: number } = {}
): DeckEntryView {
  const id = nextId++;
  const { category, ...rest } = extra;
  return {
    id,
    card_id: id,
    oracle_id: `oracle-${id}`,
    card_name: name,
    mana_cost: null,
    type_line: "Instant",
    printing_id: null,
    scryfall_id: null,
    set_code: null,
    collector_number: null,
    image_uri: null,
    quantity,
    categories: category ? [{ category_id: category, is_primary: true }] : [],
    ...NO_CARD_DATA,
    legalities: { commander: "legal", modern: "legal", vintage: "legal" },
    ...rest,
  };
}

const CATEGORIES: DeckCategoryView[] = [
  { id: 1, name: "Commander", position: 0, counts_in_deck: true, counts_in_price: true },
  { id: 2, name: "Ramp", position: 1, counts_in_deck: true, counts_in_price: true },
  { id: 3, name: "Sideboard", position: 2, counts_in_deck: false, counts_in_price: true },
  { id: 4, name: "Maybeboard", position: 3, counts_in_deck: false, counts_in_price: false },
];
const COMMANDER = rulesFor("Commander")!;
const plains = (quantity: number) =>
  card("Plains", quantity, { type_line: "Basic Land — Plains", color_identity: ["W"] });

test("a banned card and one outside the color identity are both errors", () => {
  const issues = checkFormat(
    {
      categories: CATEGORIES,
      entries: [
        card("Atraxa, Praetors' Voice", 1, { category: 1, color_identity: ["W", "U", "B", "G"] }),
        card("Sol Ring", 1, { category: 2 }),
        card("Lightning Bolt", 1, { color_identity: ["R"] }),
        card("Jeweled Lotus", 1, { category: 2, legalities: { commander: "banned" } }),
        plains(96),
        // Not part of the deck: neither checked nor counted.
        card("Mox Pearl", 1, { category: 4, legalities: { commander: "banned" } }),
      ],
    },
    COMMANDER
  );

  assert.deepEqual(
    issues.map((issue) => [issue.kind, issue.severity, issue.title, issue.cards]),
    [
      ["legality", "error", "Not legal in Commander.", [{ name: "Jeweled Lotus", detail: "banned" }]],
      [
        "identity",
        "error",
        "Outside the color identity of Atraxa, Praetors' Voice (W U B G).",
        [{ name: "Lightning Bolt", detail: "R" }],
      ],
    ]
  );
});

test("count and copies: exactly 100, singleton, with the rules text's exceptions", () => {
  const solRing = card("Sol Ring", 1, { category: 2 });
  const issues = checkFormat(
    {
      categories: CATEGORIES,
      entries: [
        solRing,
        // The same card in another printing or category.
        card("Sol Ring", 1, { card_id: solRing.card_id }),
        card("Relentless Rats", 20, {
          oracle_text: "A deck can have any number of cards named Relentless Rats.",
        }),
        card("Seven Dwarves", 8, {
          oracle_text: "A deck can have up to seven cards named Seven Dwarves.",
        }),
        plains(69),
      ],
    },
    COMMANDER
  );

  assert.deepEqual(
    issues.map((issue) => [issue.kind, issue.severity, issue.title, issue.cards]),
    [
      ["size", "error", "Commander decks have exactly 100 cards; this one has 99.", []],
      [
        "copies",
        "error",
        "Commander is singleton: one copy of each card, basic lands aside.",
        [
          { name: "Sol Ring", detail: "2 of 1" },
          { name: "Seven Dwarves", detail: "8 of 7" },
        ],
      ],
      [
        "commander",
        "warning",
        "No commander: put yours in a category named “Commander” to check colors.",
        [],
      ],
    ]
  );
});

test("constructed: 60 cards, four copies over deck and sideboard, 15 in the sideboard", () => {
  const bolt = card("Lightning Bolt", 3);
  const mountain = card("Mountain", 57, { type_line: "Basic Land — Mountain" });
  const issues = checkFormat(
    {
      categories: CATEGORIES,
      entries: [
        bolt,
        card("Lightning Bolt", 2, { category: 3, card_id: bolt.card_id }),
        mountain,
        card("Mountain", 10, { category: 3, card_id: mountain.card_id, type_line: mountain.type_line }),
        card("Pyroblast", 4, { category: 3 }),
        card("Hymn to Tourach", 1, { category: 3, legalities: { modern: "not_legal" } }),
      ],
    },
    rulesFor("modern")!
  );

  assert.deepEqual(
    issues.map((issue) => [issue.kind, issue.title, issue.cards.map((item) => `${item.name}: ${item.detail}`)]),
    [
      ["copies", "At most 4 copies of a card, basic lands aside.", ["Lightning Bolt: 5 of 4"]],
      ["legality", "Not legal in Modern.", ["Hymn to Tourach: not legal"]],
      ["sideboard", "The sideboard has 17 cards; at most 15 are allowed.", []],
    ]
  );
});

test("restricted cards are one-ofs; a legal deck has no issues", () => {
  const restricted = card("Sol Ring", 2, { legalities: { vintage: "restricted" } });
  const vintage = rulesFor("Vintage")!;

  assert.deepEqual(
    checkFormat({ categories: CATEGORIES, entries: [restricted, card("Island", 58, { type_line: "Basic Land — Island" })] }, vintage)
      .map((issue) => issue.cards),
    [[{ name: "Sol Ring", detail: "2 of 1" }]]
  );
  assert.deepEqual(
    checkFormat(
      {
        categories: CATEGORIES,
        entries: [
          card("Kenrith, the Returned King", 1, { category: 1, color_identity: ["W", "U", "B", "R", "G"] }),
          card("Lightning Bolt", 1, { color_identity: ["R"] }),
          plains(98),
        ],
      },
      COMMANDER
    ),
    []
  );
});

test("formats are known by name and common nicknames", () => {
  assert.equal(rulesFor("EDH")?.key, "commander");
  assert.equal(rulesFor("Pauper EDH")?.key, "paupercommander");
  assert.equal(rulesFor("standard-brawl")?.maxCards, 60);
  assert.equal(rulesFor("casual"), null);
  assert.equal(rulesFor(null), null);
  assert.equal(copyLimit({ type_line: "Basic Snow Land — Island", oracle_text: null }, COMMANDER), Infinity);
});
