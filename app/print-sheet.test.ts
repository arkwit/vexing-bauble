import assert from "node:assert/strict";
import { test } from "node:test";

import type { ProxyCard } from "./actions";
import {
  addToPrintList,
  maxGap,
  PAPERS,
  printFaces,
  readPrintList,
  sheetLayout,
  sheets,
} from "./print-sheet";

const at = (slot: { x: number; y: number }) => [slot.x, slot.y];

test("A4 without a gap: the 3 × 3 cards in the middle of the page", () => {
  const layout = sheetLayout(PAPERS.a4, 0);

  assert.equal(layout.slots.length, 9);
  assert.deepEqual(at(layout.slots[0]), [10.5, 16.5]);
  assert.deepEqual(at(layout.slots[4]), [73.5, 104.5]);
  assert.deepEqual(at(layout.slots[8]), [136.5, 192.5]);
});

test("the gap goes between the cards; the largest leaves 5 mm to the edge", () => {
  assert.deepEqual(at(sheetLayout(PAPERS.a4, 2).slots[1]), [73.5, 14.5]);
  assert.deepEqual(at(sheetLayout(PAPERS.letter, 0).slots[0]), [13.45, 7.7]);
  assert.equal(maxGap(PAPERS.a4), 5.5);
  assert.equal(maxGap(PAPERS.letter), 2.5);
  // Too large a gap is cut down to the largest.
  assert.deepEqual(at(sheetLayout(PAPERS.letter, 9).slots[0]), at(sheetLayout(PAPERS.letter, 2.5).slots[0]));
});

test("crop marks in the margins, at every card edge", () => {
  const flush = sheetLayout(PAPERS.a4, 0).marks;
  // Shared edges without a gap: 4 columns of marks, top and bottom, and 4
  // rows, left and right.
  assert.equal(flush.length, 16);
  assert.deepEqual(flush[0], { x1: 10.5, y1: 10.5, x2: 10.5, y2: 15.5 });
  assert.ok(flush.some((mark) => mark.x1 === 199.5 && mark.y1 === 281.5));
  assert.ok(flush.some((mark) => mark.y1 === 104.5 && mark.x1 === 4.5 && mark.x2 === 9.5));
  // Each card its own edges with a gap.
  assert.equal(sheetLayout(PAPERS.a4, 2).marks.length, 24);
  // Never off the page: Letter leaves 7.7 mm at the top and bottom.
  const top = sheetLayout(PAPERS.letter, 0).marks[0];
  assert.deepEqual([top.y1, top.y2], [1.7, 6.7]);
});

function proxy(printingId: number, faces: string[]): ProxyCard {
  return {
    printing_id: printingId,
    card_id: printingId,
    oracle_id: `oracle-${printingId}`,
    card_name: faces.join(" // "),
    set_code: "tst",
    set_name: null,
    collector_number: String(printingId),
    faces: faces.map((name) => ({ name, image_uri: `${name}.png`, preview_uri: `${name}.jpg` })),
  };
}

test("each copy of a card, a double-faced one front and back, nine to a page", () => {
  const cards = new Map([
    [1, proxy(1, ["Delver", "Aberration"])],
    [2, proxy(2, ["Bolt"])],
    [3, proxy(3, [])],
  ]);
  const faces = printFaces(
    [
      { printing_id: 1, quantity: 2 },
      { printing_id: 2, quantity: 6 },
      // Without an image, or not loaded (yet): nothing to print.
      { printing_id: 3, quantity: 1 },
      { printing_id: 4, quantity: 1 },
    ],
    cards
  );

  assert.deepEqual(
    faces.map((face) => face.name),
    ["Delver", "Aberration", "Delver", "Aberration", "Bolt", "Bolt", "Bolt", "Bolt", "Bolt", "Bolt"]
  );
  assert.deepEqual(sheets(faces).map((page) => page.length), [9, 1]);
});

test("the print list adds up a printing added again, and survives bad storage", () => {
  const list = addToPrintList(
    [{ printing_id: 5, quantity: 1 }],
    [
      { printing_id: 7, quantity: 1 },
      { printing_id: 5, quantity: 2 },
    ]
  );

  assert.deepEqual(list, [
    { printing_id: 5, quantity: 3 },
    { printing_id: 7, quantity: 1 },
  ]);
  assert.deepEqual(readPrintList(JSON.stringify(list)), list);
  // A printing twice, as an older version could store it: once, added up.
  assert.deepEqual(
    readPrintList(JSON.stringify([{ printing_id: 5, quantity: 3 }, { printing_id: 5, quantity: 1 }])),
    [{ printing_id: 5, quantity: 4 }]
  );
  assert.deepEqual(readPrintList("not json"), []);
  assert.deepEqual(readPrintList(null), []);
  assert.deepEqual(
    readPrintList(JSON.stringify([{ printing_id: 1, quantity: 0 }, { printing_id: "x" }, { printing_id: 2, quantity: 3 }])),
    [{ printing_id: 2, quantity: 3 }]
  );
});
