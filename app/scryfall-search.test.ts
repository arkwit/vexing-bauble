import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Card } from "@/types/card";
import { parseScryfallSearch } from "./scryfall-search";
import { makeCard, makePrinting } from "./test-fixtures";

function matches(query: string, card: Card) {
  const result = parseScryfallSearch(query);
  assert.deepEqual(result.unsupportedTerms, [], `unsupported terms in ${query}`);
  assert.deepEqual(result.syntaxErrors, [], `syntax errors in ${query}`);
  return result.matches(card, card.printings[0]);
}

const grizzlyBears = makeCard(
  1,
  "Grizzly Bears",
  [makePrinting(10, "10e", "268", [], { rarity: "common" })],
  {
    oracle_text: "",
    filter_data: {
      colors: ["G"],
      color_identity: ["G"],
      power: "2",
      toughness: "2",
    },
  }
);

// Transform DFC: Scryfall lists colors per face only.
const delver = makeCard(
  2,
  "Delver of Secrets // Insectile Aberration",
  [makePrinting(20, "isd", "51", [], { rarity: "common" })],
  {
    filter_data: {
      color_identity: ["U"],
      card_faces: [{ colors: ["U"] }, { colors: ["U"] }],
    },
  }
);

const warhammerCard = makeCard(
  3,
  "Abaddon the Despoiler",
  [
    makePrinting(30, "40k", "2", [], {
      rarity: "mythic",
      filter_data: { set_name: "Warhammer 40,000 Commander" },
    }),
  ],
  {
    oracle_text: "Creatures you control get +1/+1.",
    filter_data: { colors: ["U", "B", "R"], color_identity: ["U", "B", "R"] },
  }
);

describe("parseScryfallSearch", () => {
  test("c: means at least these colors, id: fits within the identity", () => {
    assert.equal(matches("c:g", grizzlyBears), true);
    assert.equal(matches("c:gw", grizzlyBears), false);
    assert.equal(matches("id:gw", grizzlyBears), true);
    assert.equal(matches("id:w", grizzlyBears), false);
  });

  test("double-faced cards take their colors from the faces", () => {
    assert.equal(matches("c:u", delver), true);
    assert.equal(matches("is:multicolor", delver), false);
  });

  test("e: matches set codes exactly", () => {
    assert.equal(matches("e:40k", warhammerCard), true);
    assert.equal(matches("e:war", warhammerCard), false);
  });

  test("r: compares rarity by rank", () => {
    assert.equal(matches("r:c", grizzlyBears), true);
    assert.equal(matches("r:c", warhammerCard), false);
    assert.equal(matches("r>=rare", warhammerCard), true);
  });

  test("pt takes a pair or a total", () => {
    assert.equal(matches("pt:2/2", grizzlyBears), true);
    assert.equal(matches("pt:3/3", grizzlyBears), false);
    assert.equal(matches("pt>=4", grizzlyBears), true);
    assert.equal(matches("pt>4", grizzlyBears), false);
  });

  test("a slash inside a value is not a regex", () => {
    assert.equal(matches("o:+1/+1", warhammerCard), true);
  });

  test("unknown rarities are reported, not silently ignored", () => {
    assert.deepEqual(parseScryfallSearch("r:legendary").unsupportedTerms, [
      "r:legendary",
    ]);
  });
});
