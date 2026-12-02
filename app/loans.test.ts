import assert from "node:assert/strict";
import { test } from "node:test";

import { describeLoan, foldCase, formatLoanDate, lendNotice, today } from "./loans";

test("loans read as 'Lent to … since …' with a German date, wherever it runs", () => {
  // APP_LOCALE, not the machine's language: the tests run in English on GitHub.
  const since = "20.11.2026";

  assert.equal(formatLoanDate("2026-11-20"), since);
  assert.equal(
    describeLoan({ borrower: "Max", lent_at: "2026-11-20", name: "Lent to Max" }),
    `Lent to Max since ${since}`
  );
  // Without a borrower (an older backup, say), the name says who, once.
  assert.equal(describeLoan({ borrower: null, lent_at: null, name: "Lent to Ana" }), "Lent to Ana");
  assert.equal(describeLoan({ borrower: null, lent_at: null, name: "Box at Ana's" }), "Lent to Box at Ana's");
});

test("borrowers match whatever the case, like Python's casefold()", () => {
  assert.equal(foldCase("Straße"), foldCase("STRASSE"));
  // Python's casefold() makes "ss" of the capital sharp s too.
  assert.equal(foldCase("STRAẞE"), "strasse");
  assert.equal(foldCase(" MAX "), "max");
  assert.notEqual(foldCase("Max"), foldCase("Mia"));
});

test("the notice says when cards joined an open loan, which keeps its date", () => {
  const loan = { borrower: "Max", lent_at: "2026-11-20", name: "Lent to Max" };
  const since = "20.11.2026";

  assert.equal(lendNotice(loan, 1, false), "Lent 1 copy to Max.");
  assert.equal(
    lendNotice(loan, 2, true),
    `Lent 2 copies to Max, added to the open loan since ${since}.`
  );
  assert.equal(lendNotice({ ...loan, borrower: null }, 1, false), "Lent 1 copy to Max.");
});

test("today is the local date", () => {
  assert.equal(today(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
});
