import assert from "node:assert/strict";
import { test } from "node:test";

import { describeLoan, formatLoanDate, today } from "./loans";

test("loans read as 'Lent to … since …' in the reader's date format", () => {
  const since = new Date(2026, 10, 20).toLocaleDateString(undefined, { dateStyle: "medium" });

  assert.equal(formatLoanDate("2026-11-20"), since);
  assert.equal(
    describeLoan({ borrower: "Max", lent_at: "2026-11-20", name: "Lent to Max" }),
    `Lent to Max since ${since}`
  );
  assert.equal(describeLoan({ borrower: null, lent_at: null, name: "Lent to Ana" }), "Lent to Lent to Ana");
});

test("today is the local date", () => {
  assert.equal(today(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
});
