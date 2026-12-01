import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { CardMatch, ResolvedPrinting } from "./actions";
import { readDeckList } from "./deck-list";
import {
  applySet,
  applyToAll,
  buildRows,
  deckFromList,
  distributePrice,
  effectiveFinish,
  hasCommander,
  importPayload,
  rowIssues,
  type ListRow,
} from "./list-import";

function printing(
  id: number,
  setCode: string,
  number: string,
  overrides: Partial<ResolvedPrinting> = {}
): ResolvedPrinting {
  return {
    id,
    scryfall_id: `${setCode}-${number}`,
    set_code: setCode,
    collector_number: number,
    image_uri: null,
    finishes: ["nonfoil", "foil"],
    eur_price: "1.00",
    eur_foil_price: "3.00",
    ...overrides,
  };
}

function match(
  name: string,
  found: ResolvedPrinting | null,
  { typeLine = "Artifact", ambiguous = false } = {}
): CardMatch {
  return {
    card: { id: name.length, oracle_id: `oracle-${name}`, name, type_line: typeLine, mana_cost: null },
    printing: found,
    printing_source: found ? "listed" : null,
    listed_printing_missing: !found && !ambiguous,
    listed_printing_ambiguous: ambiguous,
  };
}

const notFound: CardMatch = {
  card: null,
  printing: null,
  printing_source: null,
  listed_printing_missing: false,
};

function rowsFor(text: string, matches: CardMatch[]) {
  return buildRows(readDeckList(text).lines, matches);
}

const complete = (rows: ListRow[]) =>
  applyToAll(applyToAll(rows, "language", "German"), "condition", "Near Mint");

describe("buildRows", () => {
  test("takes only what the list names; language and condition stay open", () => {
    const rows = rowsFor(
      [
        "1 Sol Ring (C21) 263",
        "1 Arcane Signet (C21)",
        "1 Command Tower",
        "1 Mystery Card",
        "10 Forest (C21) 310",
        "1 Soldier (TC21) 2",
        "Maybeboard",
        "1 Opt (XLN) 65",
      ].join("\n"),
      [
        match("Sol Ring", printing(1, "c21", "263")),
        match("Arcane Signet", null, { ambiguous: true }),
        match("Command Tower", null),
        notFound,
        match("Forest", printing(2, "c21", "310"), { typeLine: "Basic Land — Forest" }),
        match("Soldier", printing(3, "tc21", "2"), { typeLine: "Token Creature — Soldier" }),
        match("Opt", printing(4, "xln", "65"), { typeLine: "Instant" }),
      ]
    );

    assert.deepEqual(
      rows.map((row) => [row.line.name, row.printing?.setCode ?? null, row.printingNote, row.selected]),
      [
        ["Sol Ring", "c21", null, true],
        ["Arcane Signet", null, { kind: "ambiguous", setCode: "c21" }, true],
        ["Command Tower", null, { kind: "no-set" }, true],
        ["Mystery Card", null, { kind: "no-set" }, true],
        // Basic lands, tokens and the maybeboard only if picked.
        ["Forest", "c21", null, false],
        ["Soldier", "tc21", null, false],
        ["Opt", "xln", null, false],
      ]
    );
    assert.deepEqual(rowIssues(rows[0]), ["language", "condition"]);
    assert.deepEqual(rowIssues(rows[1]), ["printing", "language", "condition"]);
    assert.deepEqual(rowIssues(rows[3]), ["card", "printing", "language", "condition"]);
    // Rows left out need nothing.
    assert.deepEqual(rowIssues(rows[4]), []);
  });
});

describe("finishes", () => {
  test("follow the list, else nonfoil, else the printing's only finish", () => {
    const rows = complete(
      rowsFor(
        [
          "1 Sol Ring (C21) 263 *F*",
          "1 Arcane Signet (C21) 236",
          "1 Foil Only (P21) 1",
          "1 Foil Or Etched (CMM) 2",
          "1 Not Foil (M10) 3 *F*",
        ].join("\n"),
        [
          match("Sol Ring", printing(1, "c21", "263")),
          match("Arcane Signet", printing(2, "c21", "236")),
          match("Foil Only", printing(3, "p21", "1", { finishes: ["foil"] })),
          match("Foil Or Etched", printing(4, "cmm", "2", { finishes: ["foil", "etched"] })),
          match("Not Foil", printing(5, "m10", "3", { finishes: ["nonfoil"] })),
        ]
      )
    );

    assert.deepEqual(rows.map(effectiveFinish), ["Foil", "Nonfoil", "Foil", null, "Foil"]);
    assert.deepEqual(
      rows.map((row) => rowIssues(row)),
      [[], [], [], ["finish"], ["finish"]]
    );
    // Chosen for all, it holds where the printing has it.
    const etched = applyToAll(rows, "finish", "Etched");
    assert.deepEqual(
      etched.map((row) => rowIssues(row)),
      [["finish"], ["finish"], ["finish"], [], ["finish"]]
    );
  });
});

describe("applySet", () => {
  test("takes the set's printing where the card is in it once, keeps the rest", () => {
    const rows = rowsFor(
      [
        "1 Sol Ring",
        "1 Arcane Signet (CMM) 400",
        "1 Lightning Greaves",
        "1 Prosper, Tome-Bound (AFC) 2",
        "1 Command Tower (CMM) 420",
        "1 Mystery",
      ].join("\n"),
      [
        match("Sol Ring", null),
        match("Arcane Signet", printing(9, "cmm", "400")),
        match("Lightning Greaves", null),
        match("Prosper, Tome-Bound", printing(10, "afc", "2")),
        match("Command Tower", printing(11, "cmm", "420")),
        notFound,
      ]
    );

    const applied = applySet(rows, " AFC ", [
      match("Sol Ring", printing(1, "afc", "215")),
      match("Arcane Signet", null),
      match("Lightning Greaves", null, { ambiguous: true }),
      match("Prosper, Tome-Bound", null, { ambiguous: true }),
      match("Command Tower", null, { ambiguous: true }),
      null,
    ]);

    assert.deepEqual(
      applied.map((row) => [
        row.printing && `${row.printing.setCode} ${row.printing.collectorNumber}`,
        row.printingNote,
      ]),
      [
        ["afc 215", null],
        // Not in the set: its own printing stays.
        ["cmm 400", { kind: "not-in-set", setCode: "afc" }],
        // In the set more than once: one of the set's stays, others go.
        [null, { kind: "several-in-set", setCode: "afc" }],
        ["afc 2", null],
        [null, { kind: "several-in-set", setCode: "afc" }],
        [null, { kind: "no-set" }],
      ]
    );
  });
});

describe("distributePrice", () => {
  const rows = complete(
    rowsFor(
      ["2 Sol Ring (C21) 263", "1 Arcane Signet (C21) 236", "1 Unpriced (C21) 1"].join("\n"),
      [
        match("Sol Ring", printing(1, "c21", "263", { eur_price: "2.00" })),
        match("Arcane Signet", printing(2, "c21", "236", { eur_price: "1.00" })),
        match("Unpriced", printing(3, "c21", "1", { eur_price: null })),
      ]
    )
  );

  test("splits by market value, to the cent", () => {
    const prices = distributePrice(rows, 1000);

    assert.deepEqual(
      rows.map((row) => prices.get(row.id)),
      [[400, 400], [200], [0]]
    );
  });

  test("splits evenly without any market value, the rest to the first", () => {
    const unpriced = rows.map((row) => ({ ...row, printing: { ...row.printing!, prices: { Nonfoil: null, Foil: null, Etched: null } } }));

    const prices = distributePrice(unpriced, 1001);

    assert.deepEqual(
      unpriced.map((row) => prices.get(row.id)),
      [[251, 250], [250], [250]]
    );
  });
});

describe("importPayload", () => {
  const rows = rowsFor(
    ["2 Sol Ring (C21) 263", "1 Sol Ring (C21) 263 *F*", "1 Arcane Signet (C21) 236", "10 Forest (C21) 310"].join("\n"),
    [
      match("Sol Ring", printing(1, "c21", "263")),
      match("Sol Ring", printing(1, "c21", "263")),
      match("Arcane Signet", printing(2, "c21", "236")),
      match("Forest", printing(3, "c21", "310"), { typeLine: "Basic Land — Forest" }),
    ]
  );

  test("refuses incomplete lines", () => {
    assert.throws(() =>
      importPayload(rows, { locationId: null, purchaseDate: "", totalPriceCents: null })
    );
  });

  test("groups the selected copies by printing, in the chosen location", () => {
    const payload = importPayload(complete(rows), {
      locationId: 7,
      purchaseDate: "2026-12-01",
      totalPriceCents: null,
    });

    const copy = { condition: "Near Mint", language: "German", purchase_price: null,
      purchase_date: "2026-12-01", notes: null, location_id: 7 };
    assert.deepEqual(payload, [
      { scryfall_id: "c21-263", copies: [
        { ...copy, finish: "Nonfoil", quantity: 2 },
        { ...copy, finish: "Foil", quantity: 1 },
      ] },
      { scryfall_id: "c21-236", copies: [{ ...copy, finish: "Nonfoil", quantity: 1 }] },
    ]);
  });

  test("gives each copy its share of the total price", () => {
    const payload = importPayload(complete(rows), {
      locationId: null,
      purchaseDate: "",
      totalPriceCents: 900,
    });

    // 2 × 1.00 nonfoil, 1 × 3.00 foil, 1 × 1.00: 9.00 in shares of 6.
    assert.deepEqual(
      payload.flatMap((item) => item.copies.map((copy) => [item.scryfall_id, copy.finish, copy.purchase_price, copy.quantity])),
      [
        ["c21-263", "Nonfoil", "1.50", 2],
        ["c21-263", "Foil", "4.50", 1],
        ["c21-236", "Nonfoil", "1.50", 1],
      ]
    );
  });
});

describe("deckFromList", () => {
  const list = readDeckList(
    [
      "Commander",
      "1 Prosper, Tome-Bound (AFC) 2",
      "Deck",
      "1 Sol Ring (AFC) 215",
      "8 Mountain",
      "1 Mystery Card",
      "Maybeboard",
      "1 Opt",
    ].join("\n")
  );
  const rows = complete(
    buildRows(list.lines, [
      match("Prosper, Tome-Bound", printing(1, "afc", "2", { finishes: ["foil"], eur_foil_price: "4.00" })),
      match("Sol Ring", printing(2, "afc", "215")),
      match("Mountain", null, { typeLine: "Basic Land — Mountain" }),
      notFound,
      match("Opt", null, { typeLine: "Instant" }),
    ])
  ).map((row) => (row.line.name === "Mystery Card" ? { ...row, selected: false } : row));

  test("lists every card with a card found, copies only the selected ones", () => {
    const input = deckFromList(rows, list.categories, {
      name: " Dungeons ",
      format: "Commander",
      homeLocationId: 4,
      purchaseDate: "",
      totalPriceCents: 500,
    });

    assert.equal(input.name, "Dungeons");
    assert.equal(input.home_location_id, 4);
    assert.deepEqual(input.categories, [
      { name: "Commander", counts_in_deck: true, counts_in_price: true },
      { name: "Maybeboard", counts_in_deck: false, counts_in_price: false },
    ]);
    assert.deepEqual(
      input.entries.map((entry) => [entry.card_id, entry.printing_id, entry.quantity, entry.categories, entry.match_any_printing]),
      [
        ["Prosper, Tome-Bound".length, 1, 1, ["Commander"], false],
        ["Sol Ring".length, 2, 1, [], false],
        // Basic lands and the maybeboard: listed, without copies.
        ["Mountain".length, null, 8, [], true],
        ["Opt".length, null, 1, ["Maybeboard"], true],
      ]
    );
    assert.deepEqual(
      input.copies.map((copy) => [copy.printing_id, copy.finish, copy.language, copy.purchase_price, copy.quantity]),
      [
        [1, "Foil", "German", "4.00", 1],
        [2, "Nonfoil", "German", "1.00", 1],
      ]
    );
  });

  test("a Commander section makes a Commander deck", () => {
    assert.equal(hasCommander(list.categories), true);
    const noCommander = readDeckList(["4 Lightning Bolt", "Sideboard", "2 Pyroblast"].join("\n"));
    assert.equal(hasCommander(noCommander.categories), false);
  });
});
