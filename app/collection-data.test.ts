// /collection sends a slimmed filter_data (backend/collection_data.py). These
// tests check that filters and the Scryfall search find the same cards in it
// as in Scryfall's full data, on real catalog cards chosen for their special
// cases (backend/tests/fixtures; the backend tests check that the slimmed file
// is what /collection sends for the full one).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import type { Card } from "@/types/card";
import {
  FILTER_FIELDS,
  FORMAT_OPTIONS,
  LEGALITY_OPTIONS,
  getFilterFieldValue,
  matchesFilterGroups,
  type FilterField,
  type FilterOperator,
  type FilterRule,
} from "./card-filters";
import { parseScryfallSearch } from "./scryfall-search";

function readSample(name: string): Card[] {
  return JSON.parse(
    readFileSync(new URL(`../backend/tests/fixtures/${name}`, import.meta.url), "utf-8")
  );
}

const full = readSample("collection-sample.json");
const slim = readSample("collection-sample-slim.json");

function printingsOf(cards: Card[]) {
  return cards.flatMap((card) => card.printings.map((printing) => ({ card, printing })));
}

/** The printings a rule finds. */
function filterMatches(cards: Card[], rule: FilterRule) {
  return printingsOf(cards)
    .filter(({ card, printing }) =>
      matchesFilterGroups(card, printing, [{ id: "g", operator: "and", rules: [rule] }], "and")
    )
    .map(({ printing }) => printing.id);
}

function searchMatches(cards: Card[], query: string) {
  const search = parseScryfallSearch(query);
  assert.deepEqual(search.unsupportedTerms, [], `unsupported terms in ${query}`);
  assert.deepEqual(search.syntaxErrors, [], `syntax errors in ${query}`);
  return printingsOf(cards)
    .filter(({ card, printing }) => search.matches(card, printing))
    .map(({ printing }) => printing.id);
}

/** Every value a field takes in the sample, as the filter menus list them. */
function valuesOf(cards: Card[], field: FilterField) {
  return [
    ...new Set(
      printingsOf(cards).flatMap(({ card, printing }) => {
        const value = getFilterFieldValue(card, printing, field);
        return (Array.isArray(value) ? value : [value]).flatMap((item) =>
          ["string", "number", "boolean"].includes(typeof item) ? [String(item)] : []
        );
      })
    ),
  ].sort();
}

const OPERATORS: FilterOperator[] = ["contains", "equals", "is-not", "at-least", "at-most"];

function rulesFor(field: FilterField): FilterRule[] {
  if (field.kind === "legality") {
    return FORMAT_OPTIONS.flatMap((format) =>
      LEGALITY_OPTIONS.map((legality) => ({
        id: "r",
        field: field.key,
        operator: "equals" as const,
        value: legality.value,
        format: format.value,
      }))
    );
  }
  const values =
    field.kind === "boolean"
      ? ["true"]
      : [
          ...valuesOf(full, field),
          ...(field.options ?? []),
          "0",
          "1",
          "3",
          "2015-01-01",
          "creature",
          "a",
        ];
  return [...new Set(values)].flatMap((value) =>
    OPERATORS.map((operator) => ({ id: "r", field: field.key, operator, value }))
  );
}

describe("slimmed filter_data", () => {
  test("the sample is the real thing: slimmed, with every special case", () => {
    assert.ok(full.length > 40);
    assert.notDeepEqual(slim, full);
    // Grouped by status, so the tests below read that form.
    for (const card of slim) {
      const legalities = Object.values(card.filter_data?.legalities ?? {});
      assert.ok(legalities.length > 0 && legalities.every(Array.isArray), card.name);
    }
  });

  test("every filter finds the same printings", () => {
    let found = 0;
    for (const field of FILTER_FIELDS) {
      for (const rule of rulesFor(field)) {
        const expected = filterMatches(full, rule);
        assert.deepEqual(
          filterMatches(slim, rule),
          expected,
          `${field.key} ${rule.operator} ${rule.value} ${rule.format ?? ""}`
        );
        found += expected.length;
      }
    }
    // Not a comparison of empty results.
    assert.ok(found > 10_000, `only ${found} matches`);
  });

  test("the filter menus offer the same values", () => {
    for (const field of FILTER_FIELDS.filter((candidate) => candidate.kind === "select")) {
      assert.deepEqual(valuesOf(slim, field), valuesOf(full, field), field.key);
    }
  });

  test("every Scryfall search finds the same printings", () => {
    const queries = [
      ...[
        "reserved", "gamechanger", "foil", "nonfoil", "etched", "full", "textless", "promo",
        "reprint", "digital", "booster", "spotlight", "variation", "oversized", "funny", "dfc",
        "mdfc", "split", "flip", "meld", "transform", "colorless", "multicolor", "legendary",
        "spell", "permanent", "creature",
      ].flatMap((term) => [`is:${term}`, `-is:${term}`]),
      "has:indicator",
      "has:watermark",
      ...FORMAT_OPTIONS.flatMap(({ value }) => [`f:${value}`, `banned:${value}`, `restricted:${value}`]),
      "e:lea",
      "e:dmu",
      's:"Limited Edition Alpha"',
      'e:"Dominaria United"',
      "in:lea",
      "usd>1",
      "usd<0.5",
      "usd=0",
      "eur>1",
      "eur<1",
      "year>=2020",
      "year<2000",
      "date>=2020-01-01",
      "r:mythic",
      "r>=rare",
      "r:c",
      "c:r",
      "c>=ug",
      "id:wubrg",
      "id<=esper",
      "c:c",
      "t:creature",
      "t:legendary",
      "o:draw",
      "ft:the",
      "mv>=3",
      "mv:odd",
      "pow>=3",
      "tou<2",
      "loy>=3",
      "pt>=5",
      "a:rush",
      "lang:ja",
      "lang:any",
      "frame:future",
      "border:white",
      "kw:flying",
      "game:arena",
      "produces:g",
      "edhrec<1000",
      "cn>=100",
      "stamp:oval",
      "m:{R}",
      "name:bolt",
    ];
    for (const query of queries) {
      assert.deepEqual(searchMatches(slim, query), searchMatches(full, query), query);
    }
  });
});
