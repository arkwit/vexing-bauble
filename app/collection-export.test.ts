import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Card } from "@/types/card";
import {
  MANABOX_COLUMNS,
  MOXFIELD_COLUMNS,
  exportFileName,
  toManaBoxCsv,
  toMoxfieldCsv,
} from "./collection-export";
import { parseManaBoxCsv } from "./manabox-csv";
import { planManaBoxImport } from "./manabox-import";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

const LOCATIONS = [{ id: 1, name: "Sammlung " }];

const ABDEL = makeCard(1, "Abdel Adrian, Gorion's Ward", [
  makePrinting(
    1,
    "clb",
    "2",
    [
      makeCopy(1, 1, { purchase_price: "0.36", purchase_date: "2025-09-02" }),
      makeCopy(2, 1, { purchase_price: "0.36", purchase_date: "2025-09-02" }),
      makeCopy(3, null, { purchase_price: "0.36", purchase_date: "2025-09-02" }),
      makeCopy(4, null, { finish: "Paper/Proxy" }),
    ],
    {
      scryfall_id: "396f9198-67b6-45d8-91b4-dc853bff9623",
      set_name: "Commander Legends: Battle for Baldur's Gate",
      rarity: "uncommon",
    }
  ),
]);

const OTHERS: Card[] = [
  makeCard(2, 'Kongming, "Sleeping Dragon"', [
    makePrinting(
      2,
      "ptk",
      "13",
      [
        makeCopy(5, null, {
          finish: "Foil",
          language: "German",
          condition: "Lightly Played",
        }),
      ],
      { scryfall_id: "kongming" }
    ),
  ]),
  makeCard(3, "Delver of Secrets // Insectile Aberration", [
    makePrinting(
      3,
      "mid",
      "47",
      [
        makeCopy(6, null, {
          finish: "Etched",
          language: "French",
          condition: "excellent",
          purchase_price: "1.234",
        }),
        // Written differently by hand, still the same as an imported copy.
        makeCopy(7, null, { language: "de", condition: "NM", purchase_price: 2 }),
      ],
      { scryfall_id: "delver" }
    ),
  ]),
];

const COLLECTION = [ABDEL, ...OTHERS];

function lines(csv: string) {
  assert.ok(csv.endsWith("\r\n"));
  return csv.slice(0, -2).split("\r\n");
}

describe("toManaBoxCsv", () => {
  test("imports again without creating or missing a single copy", () => {
    const parsed = parseManaBoxCsv(toManaBoxCsv(COLLECTION, LOCATIONS));
    assert.deepEqual(parsed.errors, []);

    const plan = planManaBoxImport(parsed, COLLECTION);

    assert.equal(plan.newCopies, 0);
    assert.equal(plan.extraCopies, 0);
    assert.equal(plan.existingCopies, 7);
  });

  test("writes rows the way ManaBox does", () => {
    const [header, ...rows] = lines(toManaBoxCsv([ABDEL], LOCATIONS));

    assert.equal(header, MANABOX_COLUMNS.join(","));
    assert.deepEqual(rows, [
      `"Sammlung ",binder,"Abdel Adrian, Gorion's Ward",CLB,Commander Legends: Battle for Baldur's Gate,2,normal,uncommon,2,,396f9198-67b6-45d8-91b4-dc853bff9623,0.36,false,false,false,near_mint,en,false,EUR,2025-09-02`,
      `,,"Abdel Adrian, Gorion's Ward",CLB,Commander Legends: Battle for Baldur's Gate,2,normal,uncommon,1,,396f9198-67b6-45d8-91b4-dc853bff9623,0.36,false,false,false,near_mint,en,false,EUR,2025-09-02`,
      `,,"Abdel Adrian, Gorion's Ward",CLB,Commander Legends: Battle for Baldur's Gate,2,normal,uncommon,1,,396f9198-67b6-45d8-91b4-dc853bff9623,,false,false,false,near_mint,en,true,EUR,`,
    ]);
  });

  test("quotes names with quotes and writes app grades and prices readably", () => {
    const csv = toManaBoxCsv(OTHERS, LOCATIONS);

    assert.match(csv, /"Kongming, ""Sleeping Dragon""",PTK,,13,foil,common,1,,kongming,,false,false,false,lightly_played,de,false,EUR,/);
    assert.match(csv, /,MID,,47,etched,common,1,,delver,1\.23,false,false,false,excellent,fr,false,EUR,/);
    assert.match(csv, /,MID,,47,normal,common,1,,delver,2\.00,false,false,false,near_mint,de,false,EUR,/);
  });
});

describe("toMoxfieldCsv", () => {
  test("uses Moxfield's columns, set codes, grades and language names", () => {
    const [header, ...rows] = lines(toMoxfieldCsv(COLLECTION));

    assert.equal(header, MOXFIELD_COLUMNS.join(","));
    assert.deepEqual(rows, [
      `3,0,"Abdel Adrian, Gorion's Ward",clb,Near Mint,English,,2,False,False,0.36`,
      `1,0,"Abdel Adrian, Gorion's Ward",clb,Near Mint,English,,2,False,True,`,
      `1,0,"Kongming, ""Sleeping Dragon""",ptk,Lightly Played,German,foil,13,False,False,`,
      `1,0,Delver of Secrets // Insectile Aberration,mid,Near Mint,French,etched,47,False,False,1.23`,
      `1,0,Delver of Secrets // Insectile Aberration,mid,Near Mint,German,,47,False,False,2.00`,
    ]);
  });
});

test("export file names carry the local date", () => {
  assert.equal(
    exportFileName("manabox", new Date(2026, 10, 26, 23, 59)),
    "vexing-bauble-manabox-2026-11-26.csv"
  );
});
