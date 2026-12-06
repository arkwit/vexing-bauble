import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckNeed, Location } from "./actions";
import {
  cardmarketCondition,
  cardmarketUrl,
  copiesToMark,
  localDay,
  tradeCsv,
  tradeList,
  tradeText,
  withoutCardmarketId,
} from "./trade-list";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

const location = (id: number, name: string, kind: string): Location => ({
  id, name, color: "#000000", kind, storage_type: null, format: null, notes: null, borrower: null,
  lent_at: null, cover_printing_id: null, cover_image_uri: null, cover_card_name: null,
  cover_set_code: null, cover_collector_number: null,
});

const BOX = 1;
const DECK = 9;
const LOAN = 40;
const LOCATIONS = [location(BOX, "Box", "storage"), location(DECK, "Hobbit", "deck"), location(LOAN, "Lent to Max", "lent")];
const prices = (eur: number | null, foil: number | null = null) => ({ eur_price: eur, eur_foil_price: foil });
const COLLECTION = [
  // Hobbit needs one; one is in it, three more are free.
  makeCard(1, "Sol Ring", [
    makePrinting(10, "c21", "263", [
      makeCopy(101, DECK),
      makeCopy(102, BOX),
      makeCopy(103, BOX, { finish: "Foil" }),
      makeCopy(104, null),
    ], prices(2, 5)),
  ]),
  // Hobbit needs both: never surplus; one marked by hand all the same.
  makeCard(2, "Counterspell", [
    makePrinting(20, "mh2", "267", [makeCopy(201, BOX), makeCopy(202, BOX, { for_trade: true })], prices(1)),
  ]),
  // Basic lands are never surplus; proxies never trade.
  makeCard(3, "Forest", [makePrinting(30, "woe", "276", [makeCopy(301, BOX), makeCopy(302, BOX)], prices(0.1))], {
    type_line: "Basic Land — Forest",
  }),
  makeCard(5, "Black Lotus", [makePrinting(50, "lea", "232", [makeCopy(501, BOX, { finish: "Paper/Proxy" })], prices(20000))]),
  // One lent, one free: the lent one counts as yours, but stays out.
  makeCard(4, "Brainstorm", [makePrinting(40, "ice", "61", [makeCopy(401, LOAN), makeCopy(402, BOX)], prices(0.5))]),
  // Marked in a deck that does not list it.
  makeCard(6, "Abdel Adrian, Gorion's Ward", [makePrinting(60, "clb", "2", [makeCopy(601, DECK, { for_trade: true })], prices(0.3))]),
];
const need = (cardId: number, quantity: number): DeckNeed => ({
  deck_id: DECK, card_id: cardId, quantity, card_name: "", basic: false,
});
const NEEDS = [need(1, 1), need(2, 2)];

const ids = (keep: number) => tradeList(COLLECTION, LOCATIONS, NEEDS, keep).map((row) => [row.copy.id, row.reason]);

test("keeping none: every free copy no deck list needs, the most valuable first", () => {
  assert.deepEqual(ids(0), [
    [103, "surplus"],
    [102, "surplus"],
    [104, "surplus"],
    [202, "marked"],
    [402, "surplus"],
    [601, "marked"],
  ]);
});

test("keeping one: the cheapest stay; a lent copy counts as one kept", () => {
  assert.deepEqual(ids(1), [
    [103, "surplus"],
    [102, "surplus"],
    [202, "marked"],
    // Brainstorm: the lent one is kept, the free one is surplus...
    [402, "surplus"],
    [601, "marked"],
  ]);
  // ...unless two are kept.
  assert.ok(!ids(2).some(([id]) => id === 402));
});

test("a row says why, where and what it is worth", () => {
  const [foil] = tradeList(COLLECTION, LOCATIONS, NEEDS, 0);
  assert.deepEqual(
    [foil.card.name, foil.price, foil.owned, foil.needed, foil.locationName],
    ["Sol Ring", 5, 4, 1, "Box"]
  );
  const marked = tradeList(COLLECTION, LOCATIONS, NEEDS, 0).find((row) => row.copy.id === 202)!;
  assert.deepEqual([marked.owned, marked.needed], [2, 2]);
});

test("a needed card is never surplus, whatever is kept", () => {
  for (const keep of [0, 1, 4]) {
    assert.ok(!tradeList(COLLECTION, LOCATIONS, NEEDS, keep).some((row) => row.copy.id === 201));
  }
});

test("a lent copy or one in a deck that does not list the card covers no deck's need", () => {
  const OTHER = 10;
  const locations = [...LOCATIONS, location(OTHER, "Atraxa", "deck")];
  const collection = [
    // Hobbit lists one; one is lent, one in the box.
    makeCard(4, "Brainstorm", [makePrinting(40, "ice", "61", [makeCopy(401, LOAN), makeCopy(402, BOX)], prices(0.5))]),
    // Hobbit lists one; Atraxa, which does not, holds one; one in the box.
    makeCard(7, "Ponder", [makePrinting(70, "m12", "73", [makeCopy(701, OTHER), makeCopy(702, BOX)], prices(0.3))]),
  ];
  const needs = [need(4, 1), need(7, 1)];

  assert.deepEqual(tradeList(collection, locations, needs, 0), []);
  // Once the deck holds its copy, the free one is surplus.
  const built = collection.map((card) => ({
    ...card,
    printings: card.printings.map((printing) => ({
      ...printing,
      copies: printing.copies.map((copy) => (copy.location_id === LOAN || copy.location_id === OTHER ? { ...copy, location_id: DECK } : copy)),
    })),
  }));
  assert.deepEqual(
    tradeList(built, locations, needs, 0).map((row) => row.copy.id),
    [402, 702]
  );
});

test("the same price: by name", () => {
  const collection = [
    makeCard(8, "Zombify", [makePrinting(80, "ody", "1", [makeCopy(801, BOX)], prices(1))]),
    makeCard(9, "Animate Dead", [makePrinting(90, "ema", "78", [makeCopy(901, BOX)], prices(1))]),
  ];
  assert.deepEqual(
    tradeList(collection, LOCATIONS, [], 0).map((row) => row.card.name),
    ["Animate Dead", "Zombify"]
  );
});

test("a name is written as it is, for PowerTools to match it", () => {
  const collection = [
    makeCard(11, "+2 Mace", [makePrinting(110, "afr", "1", [makeCopy(1101, BOX, { condition: " Near Mint" })], prices(0.1))]),
  ];
  assert.equal(
    tradeCsv(tradeList(collection, LOCATIONS, [], 0)).split("\n")[1],
    ",1,+2 Mace,,NM,English,false,0.10,,Regular,"
  );
});

test("the CSV is TCG PowerTools' import format", () => {
  const collection = [
    makeCard(1, "Sol Ring", [
      makePrinting(
        10,
        "c21",
        "263",
        [
          makeCopy(101, BOX),
          makeCopy(102, null),
          makeCopy(103, BOX, { finish: "Foil", purchase_price: "4.5" }),
          makeCopy(104, BOX, { finish: "Etched", condition: "Lightly Played", language: "Simplified Chinese" }),
        ],
        { ...prices(2, 5), eur_etched_price: 7, set_name: "Commander 2021", filter_data: { cardmarket_id: 560285 } }
      ),
    ]),
    makeCard(6, "Abdel Adrian, Gorion's Ward", [
      makePrinting(60, "clb", "2", [makeCopy(601, BOX, { condition: "Damaged", language: "de" })], {
        ...prices(null),
        set_name: "Commander Legends: Battle for Baldur's Gate",
      }),
    ]),
  ];
  const rows = tradeList(collection, LOCATIONS, [], 0);
  const csv = tradeCsv(rows);

  // UTF-8 with a byte order mark, as PowerTools' example file.
  assert.ok(csv.startsWith("﻿"));
  assert.deepEqual(csv.slice(1).split("\n"), [
    "cardmarketId,quantity,name,set,condition,language,isSigned,price,comment,finishType,buyPrice",
    // Etched is foil on Cardmarket.
    "560285,1,Sol Ring,Commander 2021,GD,S-Chinese,false,7.00,,Foil,",
    "560285,1,Sol Ring,Commander 2021,NM,English,false,5.00,,Foil,4.50",
    // The same cells: one row with their count.
    "560285,2,Sol Ring,Commander 2021,NM,English,false,2.00,,Regular,",
    // No Cardmarket ID known, no price known.
    `,1,"Abdel Adrian, Gorion's Ward",Commander Legends: Battle for Baldur's Gate,PO,German,false,,,Regular,`,
  ]);
  assert.equal(withoutCardmarketId(rows), 1);
});

test("conditions as Cardmarket's codes, one step stricter than the app's grades", () => {
  assert.deepEqual(
    ["Near Mint", "NM", "Lightly Played", "Moderately Played", "Heavily Played", "Damaged"].map(cardmarketCondition),
    ["NM", "NM", "GD", "LP", "PL", "PO"]
  );
  // Cardmarket's grades from a ManaBox import keep theirs; an unknown one
  // stays, for PowerTools to report.
  assert.deepEqual(
    ["mint", "excellent", "good", "light_played", "played", "poor", "EX", "Unknown"].map(cardmarketCondition),
    ["MT", "EX", "GD", "LP", "PL", "PO", "EX", "Unknown"]
  );
});

test("a file name with the local date", () => {
  assert.equal(localDay(new Date(2026, 10, 30, 0, 30)), "2026-11-30");
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});

test("marking for trade changes only real copies not marked yet", () => {
  const printing = makePrinting(10, "c21", "263", [
    makeCopy(1, BOX),
    makeCopy(2, BOX, { for_trade: true }),
    makeCopy(3, BOX, { finish: "Paper/Proxy" }),
  ]);
  assert.deepEqual(copiesToMark([{ printing }]), [1]);
});

test("as text, for a shop or Moxfield", () => {
  const rows = tradeList(COLLECTION, LOCATIONS, NEEDS, 0);
  assert.equal(
    tradeText(rows),
    [
      "1 Sol Ring (C21) 263 *F*",
      "2 Sol Ring (C21) 263",
      "1 Counterspell (MH2) 267",
      "1 Brainstorm (ICE) 61",
      "1 Abdel Adrian, Gorion's Ward (CLB) 2",
      "",
    ].join("\n")
  );
});

test("a card's search on Cardmarket", () => {
  assert.equal(
    cardmarketUrl("Abdel Adrian, Gorion's Ward"),
    "https://www.cardmarket.com/de/Magic/Products/Search?searchString=Abdel%20Adrian%2C%20Gorion's%20Ward"
  );
});
