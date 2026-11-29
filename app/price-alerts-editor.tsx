"use client";

import { useEffect, useState } from "react";
import type { Printing } from "@/types/card";
import {
  addPriceAlert,
  deletePriceAlert,
  getPriceAlerts,
  rearmPriceAlert,
  type PriceAlert,
  type PriceAlertKind,
} from "./actions";
import { formatEuro } from "./deck-stats";
import { formatDay } from "./price-history-view";
import { alertMet, describeAlert, describeFired, parseThreshold } from "./price-alerts";

const FINISHES = ["Nonfoil", "Foil", "Etched"] as const;

function priceOf(printing: Printing, finish: string) {
  const value =
    finish === "Foil" ? printing.eur_foil_price : finish === "Etched" ? printing.eur_etched_price : printing.eur_price;
  const number = value === null ? null : Number(value);
  return number !== null && Number.isFinite(number) ? number : null;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type PriceAlertsEditorProps = {
  printing: Printing;
  /** An alert was added, watches again or went: others showing alerts reload. */
  onChanged: () => void;
};

/** The printing's price alerts in the card dialog, and a form to add one
 * (AP 6.2). */
export default function PriceAlertsEditor({ printing, onChanged }: PriceAlertsEditorProps) {
  const [alerts, setAlerts] = useState<PriceAlert[] | null>(null);
  const [version, setVersion] = useState(0);
  // The finish most of your copies have, if it has a price.
  const [finish, setFinish] = useState<string>(() => {
    const counts = new Map<string, number>();
    for (const copy of printing.copies) {
      counts.set(copy.finish, (counts.get(copy.finish) ?? 0) + 1);
    }
    const priced = FINISHES.filter((option) => priceOf(printing, option) !== null);
    return [...priced].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))[0] ?? "Nonfoil";
  });
  const [kind, setKind] = useState<PriceAlertKind>("above");
  const [threshold, setThreshold] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPriceAlerts(printing.id).then(
      (loaded) => active && setAlerts(loaded),
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [printing.id, version]);

  const price = priceOf(printing, finish);
  // Two decimals at most, as the backend keeps them.
  const parsed = parseThreshold(threshold);
  const valid = parsed !== null;
  const value = parsed ?? 0;
  const metNow = valid && alertMet(kind, value, price, price);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      setVersion((current) => current + 1);
      onChanged();
    } catch (actionError) {
      setError(getErrorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card-price-alerts" aria-labelledby={`price-alerts-${printing.id}`}>
      <h3 id={`price-alerts-${printing.id}`}>Price alerts</h3>
      {alerts && alerts.length > 0 && (
        <ul>
          {alerts.map((alert) => (
            <li key={alert.id} className={alert.triggered_day ? "fired" : undefined}>
              <span>
                <span>
                  <strong>{alert.finish}</strong> {describeAlert(alert, formatEuro)}
                </span>
                <small>
                  {alert.triggered_day
                    ? `Fired ${formatDay(alert.triggered_day)}: ${describeFired(alert, formatEuro)}`
                    : `Watching; now ${alert.current_price === null ? "no price" : formatEuro(alert.current_price)}`}
                </small>
              </span>
              {/* Only a change can watch again, from the price now: a price
                  still above or below would fire again at once. */}
              {alert.triggered_day && alert.kind === "change" && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void run(() => rearmPriceAlert(alert.id))}
                  disabled={busy}
                >
                  Watch again
                </button>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => void run(() => deletePriceAlert(alert.id))}
                disabled={busy}
                aria-label={`Delete the alert: ${alert.finish} ${describeAlert(alert, formatEuro)}`}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="price-alert-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) {
            void run(async () => {
              await addPriceAlert({ printing_id: printing.id, finish, kind, threshold: value });
              setThreshold("");
            });
          }
        }}
      >
        <span>Tell me when the</span>
        <select aria-label="Finish" value={finish} onChange={(event) => setFinish(event.target.value)} disabled={busy}>
          {FINISHES.map((option) => (
            <option key={option} value={option}>
              {option.toLowerCase()}
            </option>
          ))}
        </select>
        <span>price</span>
        <select
          aria-label="Condition"
          value={kind}
          onChange={(event) => setKind(event.target.value as PriceAlertKind)}
          disabled={busy}
        >
          <option value="above">rises to</option>
          <option value="below">falls to</option>
          <option value="change">moves by</option>
        </select>
        <label className="price-alert-threshold">
          <input
            type="number"
            min={0.01}
            // Steps count from min: with step 1, 5 % would be refused.
            step={kind === "change" ? "any" : 0.01}
            inputMode="decimal"
            aria-label={kind === "change" ? "Percent" : "Euros"}
            value={threshold}
            onChange={(event) => setThreshold(event.target.value)}
            disabled={busy}
            required
          />
          <span>{kind === "change" ? "%" : "€"}</span>
        </label>
        <button type="submit" className="secondary-button" disabled={busy || !valid}>
          Add alert
        </button>
      </form>
      <p className="deck-chart-note">
        {price === null
          ? `No ${finish.toLowerCase()} price now${kind === "change" ? ": a change needs one to start from" : ""}.`
          : `Now ${formatEuro(price)}.`}
        {metNow ? " Already met: it shows with the next catalog update." : ""} Alerts are checked
        with each catalog update and show when the app opens.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
