import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Card, OwnedCopy, Printing } from "@/types/card";
import { applyCopyChanges, loadUnlessOvertaken, olderVersion } from "./collection-updates";
import { makeCard, makeCopy, makePrinting } from "./test-fixtures";

// Three cards, the second with two printings; no copies yet.
function catalog(): Card[] {
  return [
    makeCard(1, "Counterspell", [makePrinting(10, "mh2", "267")]),
    makeCard(2, "Lightning Bolt", [makePrinting(20, "lea", "161"), makePrinting(21, "m10", "146")]),
    makeCard(3, "Sol Ring", [makePrinting(30, "c21", "263")]),
  ];
}

/** What GET /collection answers for these copies: cards and printings with
 * copies only, copies by ID (backend/collection_data.py). */
function reload(copies: OwnedCopy[]): Card[] {
  return catalog().flatMap((card) => {
    const printings: Printing[] = card.printings.flatMap((printing) => {
      const owned = copies
        .filter((copy) => copy.printing_id === printing.id)
        .sort((left, right) => left.id - right.id);
      return owned.length > 0 ? [{ ...printing, copies: owned }] : [];
    });
    return printings.length > 0 ? [{ ...card, printings }] : [];
  });
}

const copy = (id: number, printingId: number, overrides: Partial<OwnedCopy> = {}) =>
  makeCopy(id, null, { printing_id: printingId, ...overrides });

describe("applyCopyChanges", () => {
  const copies = [copy(1, 10), copy(2, 20), copy(3, 20), copy(4, 21), copy(5, 30)];

  test("a changed copy takes the place of the old one; the rest stays as it was", () => {
    const before = reload(copies);
    const marked = { ...copies[1], for_trade: true };

    const after = applyCopyChanges(before, { updated: [marked] });

    assert.deepEqual(after, reload([copies[0], marked, ...copies.slice(2)]));
    assert.equal(after?.[0], before[0]);
    assert.equal(after?.[1].printings[1], before[1].printings[1]);
    assert.notEqual(after?.[1].printings[0], before[1].printings[0]);
  });

  test("printings and cards without copies leave, as in a reload", () => {
    const before = reload(copies);

    assert.deepEqual(applyCopyChanges(before, { deleted: [4] }), reload([1, 2, 3, 5].map((id) => copies[id - 1])));
    assert.deepEqual(applyCopyChanges(before, { deleted: [1] }), reload(copies.slice(1)));
  });

  test("new copies join their printing in ID order", () => {
    const before = reload([copies[1], copies[2]]);
    const added = [copy(9, 20), copy(0, 20)];

    assert.deepEqual(applyCopyChanges(before, { added }), reload([copies[1], copies[2], ...added]));
  });

  test("a copy that changed printing moves", () => {
    const before = reload(copies);
    const moved = { ...copies[1], printing_id: 21 };

    assert.deepEqual(
      applyCopyChanges(before, { updated: [moved] }),
      reload([copies[0], moved, ...copies.slice(2)])
    );
  });

  test("a copy of a printing the collection lacks asks for a reload", () => {
    const before = reload([copies[0]]);

    assert.equal(applyCopyChanges(before, { added: [copy(7, 30)] }), null);
    assert.equal(applyCopyChanges(before, { updated: [{ ...copies[0], printing_id: 21 }] }), null);
  });

  test("any series of changes ends where a reload does", () => {
    // A fixed pseudo-random series of marks, edits, moves, adds and deletes.
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % below;
    };
    const printingIds = [10, 20, 21, 30];
    let server = [...copies];
    let local = reload(server);
    let nextId = 100;
    for (let step = 0; step < 300; step += 1) {
      const owned = local.flatMap((card) => card.printings.map((printing) => printing.id));
      const action = random(4);
      let changes;
      if (action === 0 || server.length === 0) {
        const target = owned.length > 0 ? owned[random(owned.length)] : printingIds[random(4)];
        const added = copy(nextId++, target);
        server = [...server, added];
        changes = { added: [added] };
      } else if (action === 1) {
        const gone = server[random(server.length)];
        server = server.filter((item) => item.id !== gone.id);
        changes = { deleted: [gone.id] };
      } else {
        const picked = server.filter(() => random(3) === 0);
        const updated = picked.map((item) => ({
          ...item,
          for_trade: !item.for_trade,
          location_id: random(2) ? null : random(5),
          condition: ["Near Mint", "Played"][random(2)],
        }));
        server = server.map((item) => updated.find((changed) => changed.id === item.id) ?? item);
        changes = { updated };
      }
      const next = applyCopyChanges(local, changes);
      // Only a copy of a printing not owned before needs a reload.
      local = next ?? reload(server);
      assert.deepEqual(local, reload(server), `step ${step}`);
    }
  });
});

describe("olderVersion", () => {
  test("takes the lower count of one run of the backend", () => {
    assert.equal(olderVersion("3f9a1c2e-17", "3f9a1c2e-17"), "3f9a1c2e-17");
    assert.equal(olderVersion("3f9a1c2e-17", "3f9a1c2e-18"), "3f9a1c2e-17");
    assert.equal(olderVersion("3f9a1c2e-18", "3f9a1c2e-17"), "3f9a1c2e-17");
    assert.equal(olderVersion("3f9a1c2e-9", "3f9a1c2e-10"), "3f9a1c2e-9");
  });

  test("cannot compare versions of two runs, or a missing one", () => {
    assert.equal(olderVersion("3f9a1c2e-17", "b7d40e11-2"), "");
    assert.equal(olderVersion("", "3f9a1c2e-17"), "");
    assert.equal(olderVersion("3f9a1c2e-17", ""), "");
  });
});

describe("loadUnlessOvertaken", () => {
  test("keeps an answer when nothing changed while it loaded", async () => {
    let loads = 0;
    const loaded = await loadUnlessOvertaken(
      async () => ++loads,
      () => 0
    );
    assert.equal(loaded, 1);
  });

  test("loads again when the page changed while it loaded", async () => {
    // A copy marked for trade while the first answer was on its way: that
    // answer may lack the mark, the second one has it.
    let shownChanges = 0;
    let loads = 0;
    const loaded = await loadUnlessOvertaken(
      async () => {
        loads += 1;
        if (loads === 1) {
          shownChanges += 1;
        }
        return loads;
      },
      () => shownChanges
    );
    assert.equal(loaded, 2);
  });

  test("gives up when every try is overtaken", async () => {
    let shownChanges = 0;
    let loads = 0;
    const loaded = await loadUnlessOvertaken(
      async () => {
        loads += 1;
        shownChanges += 1;
        return loads;
      },
      () => shownChanges
    );
    assert.equal(loaded, null);
    assert.equal(loads, 3);
  });
});
