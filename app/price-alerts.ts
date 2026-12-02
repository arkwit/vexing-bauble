// Price alerts (AP 6.2) in words, and whether a price meets one.
import { APP_LOCALE } from "./locale";
import type { PriceAlert, PriceAlertKind } from "./actions";

type Format = (euros: number) => string;

const percent = (value: number) =>
  `${new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 1 }).format(value)} %`;

/** "rises to 5,00 € or more", "falls to …", "moves by 20 % from 4,00 €". */
export function describeAlert(alert: Pick<PriceAlert, "kind" | "threshold" | "reference_price">, euro: Format) {
  switch (alert.kind) {
    case "above":
      return `rises to ${euro(alert.threshold)} or more`;
    case "below":
      return `falls to ${euro(alert.threshold)} or less`;
    default:
      return `moves by ${percent(alert.threshold)}${
        alert.reference_price === null ? "" : ` from ${euro(alert.reference_price)}`
      }`;
  }
}

/** What a fired alert saw: "rose to 5,40 € (alert at 5,00 € or more)". */
export function describeFired(alert: PriceAlert, euro: Format) {
  const price = alert.triggered_price ?? 0;
  if (alert.kind === "above") {
    return `rose to ${euro(price)} (alert at ${euro(alert.threshold)} or more)`;
  }
  if (alert.kind === "below") {
    return `fell to ${euro(price)} (alert at ${euro(alert.threshold)} or less)`;
  }
  const from = alert.reference_price ?? price;
  const change = from === 0 ? 0 : ((price - from) / from) * 100;
  return `${change >= 0 ? "rose" : "fell"} by ${percent(Math.abs(change))} to ${euro(price)}, from ${euro(from)}`;
}

/** A threshold as typed ("12,345" or "5"), rounded to two decimals as the
 * backend keeps it; null: not a positive number. */
export function parseThreshold(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  if (text.trim() === "" || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? rounded : null;
}

/** Whether `price` meets an alert, as the backend checks it
 * (price_alerts.met). */
export function alertMet(
  kind: PriceAlertKind,
  threshold: number,
  reference: number | null,
  price: number | null
) {
  if (price === null) {
    return false;
  }
  if (kind === "above") {
    return price >= threshold;
  }
  if (kind === "below") {
    return price <= threshold;
  }
  return reference !== null && reference !== 0 && (Math.abs(price - reference) / reference) * 100 >= threshold;
}
