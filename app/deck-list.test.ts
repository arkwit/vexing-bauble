import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { copyIdsToAssign, matchDeckList, parseDeckList } from "./deck-list";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

describe("parseDeckList", () => {
  test("reads common list formats and merges repeated cards", () => {
    const lines = parseDeckList(
      [
        "Deck",
        "4 Lightning Bolt",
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
      { quantity: 6, name: "Lightning Bolt", setCode: null, collectorNumber: null },
      { quantity: 1, name: "Sol Ring", setCode: "c21", collectorNumber: "263" },
      { quantity: 1, name: "Opt", setCode: null, collectorNumber: null },
      {
        quantity: 1,
        name: "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki",
        setCode: null,
        collectorNumber: null,
      },
    ]);
  });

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
