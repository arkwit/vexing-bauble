import assert from "node:assert/strict";
import { test } from "node:test";

import { linePath, niceTicks, sinceDay, valueChange } from "./price-history";

const VALUES = [
  { day: "2026-11-01", value: 2000 },
  { day: "2026-11-20", value: 2400 },
  { day: "2026-11-22", value: 2450 },
  { day: "2026-11-27", value: 2500 },
];

test("the change against the last day at least that many days before, else the first", () => {
  assert.deepEqual(valueChange(VALUES, 7), {
    since: "2026-11-20",
    then: 2400,
    now: 2500,
    change: 100,
    percent: (100 / 2400) * 100,
  });
  // Not 30 days of history yet: since the first day.
  assert.equal(valueChange(VALUES, 30)?.since, "2026-11-01");
  assert.equal(valueChange(VALUES.slice(0, 1), 7), null);
  assert.equal(valueChange([], 7), null);
});

test("the days a period shows: from the day compared with", () => {
  assert.equal(sinceDay(VALUES, 7), "2026-11-20");
  assert.equal(sinceDay(VALUES, null), "2026-11-01");
  assert.equal(sinceDay([], 7), null);
});

test("axis ticks in round steps around the values", () => {
  assert.deepEqual(niceTicks(2461.03, 2533.4), [2460, 2480, 2500, 2520, 2540]);
  assert.deepEqual(niceTicks(0.5, 3.75), [0, 1, 2, 3, 4]);
  // One value: a little room around it.
  assert.deepEqual(niceTicks(2, 2), [1.9, 1.95, 2, 2.05, 2.1]);
  assert.deepEqual(niceTicks(Number.NaN, 1), []);
});

test("a line breaks where a value is missing", () => {
  assert.equal(
    linePath([
      { x: 0, y: 10 },
      { x: 5, y: null },
      { x: 10, y: 20 },
      { x: 20, y: 30.25 },
    ]),
    "M0 10M10 20L20 30.25"
  );
  assert.equal(linePath([]), "");
});
