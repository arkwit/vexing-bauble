import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseManaBoxCsv } from "./manabox-csv";

const HEADER = [
  "Name",
  "Set code",
  "Collector number",
  "Foil",
  "Quantity",
  "Scryfall ID",
  "Purchase price",
  "Purchase price currency",
  "Condition",
  "Language",
  "Proxy",
];

function csvRow(values: Record<string, string>) {
  return HEADER.map((column) => {
    const value = values[column] ?? "";
    return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  }).join(",");
}

function parseRows(rows: Record<string, string>[]) {
  const defaults = {
    Name: "Card",
    Quantity: "1",
    "Scryfall ID": "id",
    "Purchase price currency": "EUR",
    Condition: "near_mint",
    Language: "en",
  };
  return parseManaBoxCsv(
    [HEADER.join(","), ...rows.map((row) => csvRow({ ...defaults, ...row }))].join("\n")
  );
}

describe("parseManaBoxCsv prices", () => {
  const cases: [string, string | null][] = [
    ["12.5", "12.5"],
    ["0,50", "0.50"],
    ["1.234,56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["1,234", "1234"],
    ["1.234.567", "1234567"],
    ["€ 3,99", "3.99"],
    ["", null],
  ];

  for (const [input, expected] of cases) {
    test(`"${input}" reads as ${expected}`, () => {
      const result = parseRows([{ "Purchase price": input }]);
      assert.deepEqual(result.errors, []);
      assert.equal(result.printings[0].copies[0].purchase_price, expected);
    });
  }

  test("rejects malformed numbers", () => {
    const result = parseRows([{ "Purchase price": "1,2,3" }]);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /purchase price is not a valid number/);
  });
});

describe("parseManaBoxCsv finishes", () => {
  test("reads ManaBox's Foil column", () => {
    const result = parseRows([
      { "Scryfall ID": "a", Foil: "normal" },
      { "Scryfall ID": "b", Foil: "foil" },
      { "Scryfall ID": "c", Foil: "etched" },
      { "Scryfall ID": "d", Foil: "Non-Foil" },
      { "Scryfall ID": "e", Foil: "true" },
    ]);

    assert.deepEqual(
      result.previewRows.map((row) => row.finish),
      ["Nonfoil", "Foil", "Etched", "Nonfoil", "Foil"]
    );
  });

  test("ManaBox's Proxy column marks proxies, whatever the foil", () => {
    const result = parseRows([
      { "Scryfall ID": "a", Foil: "foil", Proxy: "true" },
      { "Scryfall ID": "b", Foil: "normal", Proxy: "false" },
      { "Scryfall ID": "c", Foil: "normal" },
    ]);

    assert.deepEqual(
      result.previewRows.map((row) => row.finish),
      ["Paper/Proxy", "Nonfoil", "Nonfoil"]
    );
  });

  test("merges rows of the same printing and counts copies", () => {
    const result = parseRows([
      { "Scryfall ID": "a", Quantity: "2" },
      { "Scryfall ID": "a", Quantity: "1", Foil: "foil" },
    ]);

    assert.equal(result.printings.length, 1);
    assert.equal(result.printings[0].copies.length, 2);
    assert.equal(result.totalCopies, 3);
  });
});
