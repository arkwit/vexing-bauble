import assert from "node:assert/strict";
import { test } from "node:test";

import type { PriceAlert } from "./actions";
import { alertMet, describeAlert, describeFired, parseThreshold } from "./price-alerts";

const euro = (value: number) => `${value.toFixed(2)} €`;

function alert(extra: Partial<PriceAlert>): PriceAlert {
  return {
    id: 1, printing_id: 1, card_name: "Sol Ring", set_code: "c21", collector_number: "263",
    image_uri: null, finish: "Nonfoil", kind: "above", threshold: 5, reference_price: 4,
    current_price: 4, created_at: "2026-11-27T10:00:00Z", triggered_day: null,
    triggered_price: null, ...extra,
  };
}

test("an alert in words", () => {
  assert.equal(describeAlert(alert({ kind: "above" }), euro), "rises to 5.00 € or more");
  assert.equal(describeAlert(alert({ kind: "below", threshold: 1.5 }), euro), "falls to 1.50 € or less");
  assert.equal(describeAlert(alert({ kind: "change", threshold: 20 }), euro), "moves by 20 % from 4.00 €");
});

test("a fired alert says what happened", () => {
  assert.equal(
    describeFired(alert({ kind: "above", triggered_price: 5.4 }), euro),
    "rose to 5.40 € (alert at 5.00 € or more)"
  );
  assert.equal(
    describeFired(alert({ kind: "below", threshold: 3, triggered_price: 2.5 }), euro),
    "fell to 2.50 € (alert at 3.00 € or less)"
  );
  assert.equal(
    describeFired(alert({ kind: "change", threshold: 20, triggered_price: 3 }), euro),
    "fell by 25 % to 3.00 €, from 4.00 €"
  );
  assert.equal(
    describeFired(alert({ kind: "change", threshold: 20, triggered_price: 5 }), euro),
    "rose by 25 % to 5.00 €, from 4.00 €"
  );
});

test("a threshold as typed, to the cent or hundredth of a percent", () => {
  assert.equal(parseThreshold("12.345"), 12.35);
  assert.equal(parseThreshold("0,5"), 0.5);
  assert.equal(parseThreshold(" 5 "), 5);
  // Nothing left after rounding, or not a positive number.
  assert.equal(parseThreshold("0.001"), null);
  assert.equal(parseThreshold("-2"), null);
  assert.equal(parseThreshold(""), null);
  assert.equal(parseThreshold("abc"), null);
});

test("whether the price now already meets a new alert", () => {
  assert.equal(alertMet("above", 5, 6, 6), true);
  assert.equal(alertMet("above", 5, 4, 4), false);
  assert.equal(alertMet("below", 5, 4, 4), true);
  // A change starts from the price now: never met at once.
  assert.equal(alertMet("change", 10, 4, 4), false);
  assert.equal(alertMet("change", 10, 4, 4.5), true);
  assert.equal(alertMet("above", 5, null, null), false);
});
