import assert from "node:assert/strict";
import { test } from "node:test";

import { APP_LOCALE, compareText } from "./locale";

// A Node built with English data only (small-icu, or a distribution's package
// without full ICU data) silently writes English instead, on the server too,
// and server and browser no longer match. This says so plainly.
test("Node has the data to write and sort in APP_LOCALE", () => {
  const supported = {
    NumberFormat: Intl.NumberFormat.supportedLocalesOf(APP_LOCALE),
    DateTimeFormat: Intl.DateTimeFormat.supportedLocalesOf(APP_LOCALE),
    Collator: Intl.Collator.supportedLocalesOf(APP_LOCALE),
  };
  for (const [kind, locales] of Object.entries(supported)) {
    assert.deepEqual(
      locales,
      [APP_LOCALE],
      `This Node has no ${APP_LOCALE} data for Intl.${kind}; install one with full ICU.`
    );
  }
  assert.equal(new Intl.NumberFormat(APP_LOCALE, { minimumFractionDigits: 2 }).format(1234.5), "1.234,50");
  assert.equal(new Date(2026, 10, 20).toLocaleDateString(APP_LOCALE, { dateStyle: "medium" }), "20.11.2026");
});

test("texts sort the same everywhere, whatever the browser's language", () => {
  // A Swedish browser's default would put "Jötun Grunt" after "Jousting Lance"
  // and "Æther Vial" after the z's.
  assert.deepEqual(
    ["Zombie", "Jousting Lance", "Æther Vial", "Jötun Grunt", "Abrade"].sort(compareText),
    ["Abrade", "Æther Vial", "Jötun Grunt", "Jousting Lance", "Zombie"]
  );
});
