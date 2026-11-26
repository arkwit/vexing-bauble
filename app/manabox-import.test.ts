import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Card } from "@/types/card";
import { parseManaBoxCsv } from "./manabox-csv";
import { planManaBoxImport } from "./manabox-import";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

type Row = {
  id: string;
  name?: string;
  qty?: number;
  foil?: string;
  condition?: string;
  language?: string;
  price?: string;
};

function exportOf(rows: Row[]) {
  const header =
    "Name,Set code,Collector number,Foil,Quantity,Scryfall ID,Purchase price,Purchase price currency,Condition,Language";
  const lines = rows.map((row) =>
    [
      row.name ?? `Card ${row.id}`,
      "tst",
      row.id,
      row.foil ?? "normal",
      row.qty ?? 1,
      row.id,
      row.price ?? "",
      "EUR",
      row.condition ?? "near_mint",
      row.language ?? "en",
    ].join(",")
  );
  const parsed = parseManaBoxCsv([header, ...lines].join("\n"));
  assert.deepEqual(parsed.errors, []);
  return parsed;
}

/** The collection after importing `plan.printings` into an empty app. */
function collectionFrom(rows: Row[], firstCopyId = 1): Card[] {
  let copyId = firstCopyId;
  return exportOf(rows).printings.map((printing, index) =>
    makeCard(
      index + 1,
      `Card ${printing.scryfall_id}`,
      [
        makePrinting(
          index + 1,
          "tst",
          printing.scryfall_id,
          printing.copies.flatMap((copy) =>
            Array.from({ length: copy.quantity }, () =>
              makeCopy(copyId++, null, {
                finish: copy.finish,
                language: copy.language,
                condition: copy.condition,
              })
            )
          ),
          { scryfall_id: printing.scryfall_id }
        ),
      ]
    )
  );
}

const EXPORT: Row[] = [
  { id: "a", qty: 2 },
  { id: "a", foil: "foil" },
  { id: "b", language: "de" },
  { id: "c", qty: 4, condition: "excellent" },
];

describe("planManaBoxImport", () => {
  test("everything is new in an empty collection", () => {
    const plan = planManaBoxImport(exportOf(EXPORT), []);

    assert.equal(plan.newCopies, 8);
    assert.equal(plan.existingCopies, 0);
    assert.deepEqual(plan.printings, exportOf(EXPORT).printings);
  });

  test("importing the same export again changes nothing", () => {
    const plan = planManaBoxImport(exportOf(EXPORT), collectionFrom(EXPORT));

    assert.equal(plan.newCopies, 0);
    assert.deepEqual(plan.printings, []);
    assert.equal(plan.existingCopies, 8);
    assert.deepEqual(plan.extraGroups, []);
  });

  test("an export with three more cards creates exactly three copies", () => {
    const newer = [...EXPORT, { id: "d" }, { id: "a", qty: 1 }, { id: "e", foil: "foil" }];

    const plan = planManaBoxImport(exportOf(newer), collectionFrom(EXPORT));

    assert.equal(plan.newCopies, 3);
    assert.deepEqual(
      plan.newGroups.map((group) => [group.name, group.finish, group.toCreate]),
      [
        ["Card a", "Nonfoil", 1],
        ["Card d", "Nonfoil", 1],
        ["Card e", "Foil", 1],
      ]
    );
    const created = plan.printings.flatMap((printing) =>
      printing.copies.map((copy) => [printing.scryfall_id, copy.quantity])
    );
    assert.deepEqual(created, [
      ["a", 1],
      ["d", 1],
      ["e", 1],
    ]);
  });

  test("existing copies absorb the first export rows; later rows are created", () => {
    const rows: Row[] = [
      { id: "a", qty: 2, price: "1.00" },
      { id: "a", qty: 1, price: "5.00" },
    ];
    const plan = planManaBoxImport(exportOf(rows), collectionFrom([{ id: "a", qty: 2 }]));

    assert.deepEqual(plan.printings, [
      {
        scryfall_id: "a",
        copies: [
          {
            quantity: 1,
            condition: "Near Mint",
            finish: "Nonfoil",
            language: "English",
            purchase_price: "5.00",
            purchase_date: null,
            notes: null,
          },
        ],
      },
    ]);
  });

  test("finish, language and condition must all match", () => {
    const app = collectionFrom([{ id: "a" }]);

    for (const different of [
      { id: "a", foil: "foil" },
      { id: "a", language: "de" },
      { id: "a", condition: "lightly_played" },
    ]) {
      assert.equal(planManaBoxImport(exportOf([different]), app).newCopies, 1);
    }
  });

  test("copies missing from the export are listed, unassigned and newest first", () => {
    const app = collectionFrom([{ id: "a", qty: 3 }]);
    const copies = app[0].printings[0].copies;
    copies[2].binder_id = 7; // the newest copy sits in a binder

    const plan = planManaBoxImport(exportOf([{ id: "a" }]), app);

    assert.equal(plan.extraCopies, 2);
    assert.deepEqual(plan.extraGroups[0].copyIds, [2, 1]);
    assert.equal(plan.extraGroups[0].inExport, 1);
    assert.equal(plan.extraGroups[0].inApp, 3);
  });

  test("proxies are never listed as missing from the export", () => {
    const proxy = makeCard(9, "Proxy", [
      makePrinting(9, "tst", "9", [makeCopy(90, null, { finish: "Paper/Proxy" })], {
        scryfall_id: "p",
      }),
    ]);

    const plan = planManaBoxImport(exportOf([{ id: "a" }]), [proxy]);

    assert.deepEqual(plan.extraGroups, []);
  });
});
