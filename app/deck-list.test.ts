import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  copyIdsToAssign,
  isBoardName,
  matchDeckList,
  parseDeckList,
  readDeckList,
} from "./deck-list";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

const line = (
  quantity: number,
  name: string,
  categories: string[] = [],
  setCode: string | null = null,
  collectorNumber: string | null = null
) => ({ quantity, name, setCode, collectorNumber, categories });

describe("readDeckList", () => {
  test("reads common list formats and merges repeated cards of one section", () => {
    const { lines, categories } = readDeckList(
      [
        "Deck",
        "4 Lightning Bolt",
        "2 lightning bolt",
        "1x Sol Ring (C21) 263 *F*",
        "1 Opt [Draw] ^Have^",
        "// a comment",
        "# another comment",
        "",
        "About",
        "Name Burn",
        "Sideboard",
        "SB: 2 Lightning Bolt",
        "Fable of the Mirror-Breaker /// Reflection of Kiki-Jiki",
      ].join("\r\n")
    );

    assert.deepEqual(lines, [
      line(6, "Lightning Bolt"),
      { ...line(1, "Sol Ring", [], "c21", "263"), finish: "Foil" },
      line(1, "Opt", ["Draw"]),
      line(2, "Lightning Bolt", ["Sideboard"]),
      line(1, "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki", ["Sideboard"]),
    ]);
    assert.deepEqual(categories, [
      { name: "Draw", countsInDeck: true, countsInPrice: true },
      { name: "Sideboard", countsInDeck: false, countsInPrice: false },
    ]);
  });

  test("takes Archidekt's categories and their flags, the commander first", () => {
    const { lines, categories } = readDeckList(
      [
        "1x Sol Ring (c21) 263 [Ramp,Artifacts]",
        "1x Lightning Greaves (c21) 252 [Maybeboard{noDeck}{noPrice}] ^Buy,#0066ff^",
        "1x Arcane Signet (c21) 236 *F* [Ramp,Sideboard{noDeck}]",
        "1x Atraxa, Praetors' Voice (2x2) 190 *F* [Commander{top}]",
      ].join("\n")
    );

    assert.deepEqual(lines, [
      line(1, "Sol Ring", ["Ramp", "Artifacts"], "c21", "263"),
      line(1, "Lightning Greaves", ["Maybeboard"], "c21", "252"),
      { ...line(1, "Arcane Signet", ["Ramp", "Sideboard"], "c21", "236"), finish: "Foil" },
      { ...line(1, "Atraxa, Praetors' Voice", ["Commander"], "2x2", "190"), finish: "Foil" },
    ]);
    assert.deepEqual(
      categories.map((category) => [category.name, category.countsInDeck, category.countsInPrice]),
      [
        ["Commander", true, true],
        ["Ramp", true, true],
        ["Artifacts", true, true],
        ["Maybeboard", false, false],
        ["Sideboard", false, true],
      ]
    );
  });

  test("keeps foil and etched copies apart from nonfoil ones", () => {
    const { lines } = readDeckList(
      [
        "1 Sol Ring (C21) 263",
        "1 Sol Ring (C21) 263 *F*",
        "1 Sol Ring (C21) 263 *f*",
        "1 Sol Ring (CMM) 400 *E*",
      ].join("\n")
    );

    assert.deepEqual(
      lines.map((item) => [item.setCode, item.quantity, item.finish]),
      [
        ["c21", 1, undefined],
        ["c21", 2, "Foil"],
        ["cmm", 1, "Etched"],
      ]
    );
  });

  test("reads Arena and Moxfield sections and the *CMDR* marker", () => {
    const { lines } = readDeckList(
      [
        "Commander",
        "1 Atraxa, Praetors' Voice (2X2) 190",
        "",
        "Deck",
        "1 Sol Ring (C21) 263",
        "1 Kenrith, the Returned King *CMDR*",
        "",
        "Maybeboard",
        "1 Opt",
      ].join("\n")
    );

    assert.deepEqual(
      lines.map((item) => [item.name, item.categories]),
      [
        ["Atraxa, Praetors' Voice", ["Commander"]],
        ["Sol Ring", []],
        ["Kenrith, the Returned King", ["Commander"]],
        ["Opt", ["Maybeboard"]],
      ]
    );
  });
});

describe("MTGO lists: the sideboard after a blank line, without a heading", () => {
  const mtgo = ["4 Lightning Bolt", "56 Mountain", "", "3 Pyroblast", "1 Lightning Bolt"].join("\r\n");

  test("a short second block is the sideboard, and stays apart from the deck", () => {
    assert.deepEqual(
      readDeckList(mtgo).lines.map((item) => [item.quantity, item.name, item.categories]),
      [
        [4, "Lightning Bolt", []],
        [56, "Mountain", []],
        [3, "Pyroblast", ["Sideboard"]],
        [1, "Lightning Bolt", ["Sideboard"]],
      ]
    );
  });

  test("in a Commander deck, one or two cards after the blank line are the commanders", () => {
    const { lines } = readDeckList("99 Plains\n\n1 Atraxa, Praetors' Voice", { commander: true });
    assert.deepEqual(lines.map((item) => item.categories), [[], ["Commander"]]);
  });

  test("lists with headings, categories, more blocks or a long second block stay as they are", () => {
    const plain = (text: string) =>
      readDeckList(text).lines.every((item) => item.categories.length === 0);
    assert.equal(plain("4 Bolt\n\n4 Shock\n\n4 Opt"), true);
    assert.equal(plain(`4 Bolt\n\n${Array.from({ length: 16 }, (_, i) => `1 Card ${i}`).join("\n")}`), true);
    assert.deepEqual(
      readDeckList("Deck\n4 Bolt\n\n4 Shock").lines.map((item) => item.categories),
      [[], []]
    );
    assert.deepEqual(
      readDeckList("4 Bolt [Burn]\n\n1 Shock").lines.map((item) => item.categories),
      [["Burn"], []]
    );
  });
});

test("boards are known by name, whatever the case", () => {
  assert.deepEqual(
    ["Sideboard", " maybeboard ", "Considering", "Ramp"].map(isBoardName),
    [true, true, true, false]
  );
});

describe("parseDeckList", () => {

  test("skips lines with quantity 0", () => {
    assert.deepEqual(parseDeckList("0 Island"), []);
  });
});

describe("matchDeckList", () => {
  const TARGET = 5;
  const OTHER = 7;
  const bolt = makeCard(1, "Lightning Bolt", [
    makePrinting(10, "m10", "146", [makeCopy(100, TARGET), makeCopy(101, null)]),
    makePrinting(11, "2xm", "117", [makeCopy(102, null), makeCopy(103, OTHER)]),
  ]);

  test("prefers the target location, then free copies of the listed printing", () => {
    const [match] = matchDeckList(
      parseDeckList("3 Lightning Bolt (2XM) 117"),
      [bolt],
      TARGET
    );

    const defaults = match.slots.map((slot) => slot.defaultKey);
    assert.deepEqual(defaults, [
      `10|Nonfoil|English|${TARGET}`,
      "11|Nonfoil|English|none",
      "10|Nonfoil|English|none",
    ]);
    assert.equal(match.missing, 0);

    const selections = Object.fromEntries(
      match.slots.map((slot) => [slot.id, slot.defaultKey ?? ""])
    );
    assert.deepEqual(copyIdsToAssign([match], selections, TARGET), [102, 101]);
  });

  test("never moves copies out of other locations by default", () => {
    const onlyElsewhere = makeCard(2, "Counterspell", [
      makePrinting(20, "mh2", "267", [makeCopy(200, OTHER)]),
    ]);

    const [match] = matchDeckList(
      parseDeckList("4 Counterspell"),
      [onlyElsewhere],
      TARGET
    );

    assert.equal(match.slots.length, 1);
    assert.equal(match.slots[0].defaultKey, null);
    assert.equal(match.missing, 3);
  });

  test("matches front faces and ignores accents", () => {
    const fable = makeCard(3, "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki", [
      makePrinting(30, "neo", "141", [makeCopy(300, null)]),
    ]);
    const vault = makeCard(4, "Lim-Dûl's Vault", [
      makePrinting(40, "all", "116", [makeCopy(400, null)]),
    ]);

    const matches = matchDeckList(
      parseDeckList("1 Fable of the Mirror-Breaker\n1 Lim-Dul's Vault"),
      [fable, vault],
      TARGET
    );

    assert.deepEqual(
      matches.map((match) => [match.cardName, match.slots.length]),
      [
        ["Fable of the Mirror-Breaker // Reflection of Kiki-Jiki", 1],
        ["Lim-Dûl's Vault", 1],
      ]
    );
  });
});
