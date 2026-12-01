import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Card } from "@/types/card";
import { parseManaBoxCsv } from "./manabox-csv";
import { collectionFingerprint, planManaBoxImport } from "./manabox-import";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

type Row = {
  id: string;
  name?: string;
  qty?: number;
  foil?: string;
  condition?: string;
  language?: string;
  price?: string;
  date?: string;
};

function exportOf(rows: Row[]) {
  const header =
    "Name,Set code,Collector number,Foil,Quantity,Scryfall ID,Purchase price,Purchase price currency,Purchase date,Condition,Language";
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
      row.date ?? "",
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
                purchase_price: copy.purchase_price,
                purchase_date: copy.purchase_date,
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

  test("without matching purchase data, existing copies absorb the first export rows", () => {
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
    copies[2].location_id = 7; // the newest copy sits in a location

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

  test("proxies in an export are recognized when imported again", () => {
    const rows: Row[] = [{ id: "a", foil: "proxy" }];

    const plan = planManaBoxImport(exportOf(rows), collectionFrom(rows));

    assert.equal(plan.newCopies, 0);
    assert.deepEqual(plan.printings, []);
  });

  test("values written differently in the app still match", () => {
    const app = [
      makeCard(1, "Card a", [
        makePrinting(1, "tst", "a", [
          makeCopy(1, null, { finish: "foil", language: "de", condition: "NM" }),
          makeCopy(2, null, { finish: " Nonfoil", language: "german ", condition: "near mint" }),
        ], { scryfall_id: "A" }),
      ]),
    ];
    const rows: Row[] = [
      { id: "a", foil: "foil", language: "de" },
      { id: "a", language: "German" },
    ];

    const plan = planManaBoxImport(exportOf(rows), app);

    assert.equal(plan.newCopies, 0);
    assert.deepEqual(plan.extraGroups, []);
  });

  test("a new copy keeps its own purchase data even if listed first", () => {
    const owned: Row[] = [{ id: "a", price: "0.36", date: "2025-09-02" }];
    const rows: Row[] = [
      { id: "a", price: "2.00", date: "2026-01-10" },
      ...owned,
    ];

    const plan = planManaBoxImport(exportOf(rows), collectionFrom(owned));

    assert.deepEqual(
      plan.printings.flatMap((printing) =>
        printing.copies.map((copy) => [copy.purchase_price, copy.purchase_date, copy.quantity])
      ),
      [["2.00", "2026-01-10", 1]]
    );
  });

  test("a copy without a price in the export matches the price the app filled in", () => {
    const app = collectionFrom([{ id: "a", date: "2025-09-02" }]);
    app[0].printings[0].copies[0].purchase_price = "0.19";
    const rows: Row[] = [
      { id: "a", date: "2026-01-10" },
      { id: "a", date: "2025-09-02" },
    ];

    const plan = planManaBoxImport(exportOf(rows), app);

    assert.deepEqual(
      plan.printings[0].copies.map((copy) => copy.purchase_date),
      ["2026-01-10"]
    );
  });

  test("the copy suggested for deletion is the one whose purchase data left the export", () => {
    const owned: Row[] = [
      { id: "a", date: "2025-01-01" },
      { id: "a", date: "2025-02-01" },
      { id: "a", date: "2025-03-01" },
    ];
    const app = collectionFrom(owned);

    const plan = planManaBoxImport(exportOf([owned[0], owned[2]]), app);

    assert.equal(plan.extraCopies, 1);
    assert.deepEqual(plan.extraGroups[0].copyIds, [2]);
  });

  test("the plan names the collection it was made against", () => {
    assert.deepEqual(planManaBoxImport(exportOf(EXPORT), []).expectedCollection, {
      copies: 0,
      max_copy_id: null,
    });
    const app = collectionFrom(EXPORT, 5);
    assert.deepEqual(collectionFingerprint(app), { copies: 8, max_copy_id: 12 });
    assert.deepEqual(planManaBoxImport(exportOf(EXPORT), app).expectedCollection, {
      copies: 8,
      max_copy_id: 12,
    });
  });

  test("copies with missing values do not break the plan", () => {
    const app = collectionFrom([{ id: "a" }]);
    const copy = app[0].printings[0].copies[0] as unknown as Record<string, unknown>;
    copy.language = null;
    copy.condition = undefined;

    const plan = planManaBoxImport(exportOf([{ id: "a" }]), app);

    assert.equal(plan.newCopies, 1);
    assert.equal(plan.extraCopies, 1);
  });
});

describe("planManaBoxImport into one location (AP 7.3)", () => {
  const BINDER = 5;
  // Two copies of "a" in the binder, one elsewhere; "b" only elsewhere.
  const collection = collectionFrom([{ id: "a", qty: 3 }, { id: "b" }]).map((card) => ({
    ...card,
    printings: card.printings.map((printing) => ({
      ...printing,
      copies: printing.copies.map((copy) =>
        copy.id <= 2 ? { ...copy, location_id: BINDER } : { ...copy, location_id: 9 }
      ),
    })),
  }));

  test("compares the export with the location's copies only, and adds there", () => {
    const plan = planManaBoxImport(exportOf([{ id: "a", qty: 3 }, { id: "b" }]), collection, {
      locationId: BINDER,
    });

    // The third "a" and the "b" are elsewhere, so the binder lacks them.
    assert.equal(plan.existingCopies, 2);
    assert.equal(plan.newCopies, 2);
    assert.deepEqual(
      plan.printings.map((printing) => [
        printing.scryfall_id,
        printing.copies.map((copy) => [copy.quantity, copy.location_id]),
      ]),
      [
        ["a", [[1, BINDER]]],
        ["b", [[1, BINDER]]],
      ]
    );
    assert.equal(plan.extraCopies, 0);
    // The whole collection guards against a stale plan.
    assert.deepEqual(plan.expectedCollection, collectionFingerprint(collection));
  });

  test("suggests only the location's own copies for deletion", () => {
    const plan = planManaBoxImport(exportOf([{ id: "b" }]), collection, { locationId: BINDER });

    assert.equal(plan.newCopies, 1);
    assert.deepEqual(
      plan.extraGroups.map((group) => [group.name, group.copyIds]),
      [["Card a", [2, 1]]]
    );
  });

  test("the same export twice adds nothing", () => {
    const placed = collection.map((card) => ({
      ...card,
      printings: card.printings.map((printing) => ({
        ...printing,
        copies: printing.copies.map((copy) => ({ ...copy, location_id: BINDER })),
      })),
    }));

    const plan = planManaBoxImport(exportOf([{ id: "a", qty: 3 }, { id: "b" }]), placed, {
      locationId: BINDER,
    });

    assert.equal(plan.newCopies, 0);
    assert.equal(plan.extraCopies, 0);
    assert.equal(plan.existingCopies, 4);
  });
});
