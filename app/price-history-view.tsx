"use client";

import { APP_LOCALE } from "./locale";
import { useEffect, useState } from "react";
import {
  getCollectionValues,
  getPriceMovers,
  type CollectionValuePoint,
  type PriceMover,
  type PriceMovers,
} from "./actions";
import { CardImage, CardPlaceholder } from "./components/card-image";
import LineChart from "./components/line-chart";
import { formatEuro } from "./deck-stats";
import { sinceDay, valueChange } from "./price-history";

// One series: the app's green, validated on the chart surface.
const VALUE_COLOR = "#0aac23";

const PERIODS = [
  { key: "7", days: 7, label: "7 days" },
  { key: "30", days: 30, label: "30 days" },
  { key: "all", days: null, label: "All" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function formatDay(day: string) {
  return new Intl.DateTimeFormat(APP_LOCALE, { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`)
  );
}

function formatChange(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatEuro(Math.abs(value))}`;
}

function formatPercent(value: number | null) {
  if (value === null) {
    return "";
  }
  const formatted = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 1 }).format(Math.abs(value));
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${formatted} %`;
}

const tone = (value: number) => (value > 0 ? "is-positive" : value < 0 ? "is-negative" : "is-neutral");

function MoverList({ title, movers, empty }: { title: string; movers: PriceMover[]; empty: string }) {
  return (
    <section className="price-movers-list" aria-label={title}>
      <h4>{title}</h4>
      {movers.length === 0 ? (
        <p className="deck-chart-note">{empty}</p>
      ) : (
        <ol>
          {movers.map((mover) => (
            <li key={`${mover.printing_id}:${mover.finish}`}>
              <span className="price-mover-art">
                <CardImage
                  src={mover.image_uri}
                  alt=""
                  size="small"
                  fallback={<CardPlaceholder name={mover.card_name} />}
                />
              </span>
              <span className="price-mover-name">
                <strong>{mover.card_name}</strong>
                <small>
                  {mover.set_code.toUpperCase()} #{mover.collector_number} · {mover.finish}
                  {mover.copies > 1 ? ` · ${mover.copies} copies` : ""}
                </small>
              </span>
              <span className="price-mover-change">
                <strong className={`portfolio-change ${tone(mover.total_change)}`}>
                  <span aria-hidden="true">{mover.total_change > 0 ? "▲" : "▼"}</span>{" "}
                  {formatChange(mover.total_change)}
                </strong>
                <small>
                  {formatEuro(mover.price_then)} → {formatEuro(mover.price_now)}
                  {mover.percent !== null ? ` (${formatPercent(mover.percent)})` : ""}
                </small>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The collection's value over the days the backend recorded, and the
 * cards that moved it most (AP 6.1). */
export default function PriceHistoryView() {
  const [values, setValues] = useState<CollectionValuePoint[] | null>(null);
  const [error, setError] = useState("");
  const [period, setPeriod] = useState<PeriodKey>("30");
  const [movers, setMovers] = useState<Partial<Record<PeriodKey, PriceMovers>>>({});
  const [moversError, setMoversError] = useState("");
  const selected = PERIODS.find((item) => item.key === period)!;
  // "All" (null): against the first day there is.
  const moverDays = selected.days;

  useEffect(() => {
    let active = true;
    getCollectionValues().then(
      (loaded) => active && setValues(loaded),
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (movers[period]) {
      return;
    }
    let active = true;
    getPriceMovers(moverDays).then(
      (loaded) => {
        if (active) {
          setMoversError("");
          setMovers((current) => ({ ...current, [period]: loaded }));
        }
      },
      (loadError) => active && setMoversError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [period, moverDays, movers]);

  if (error) {
    return (
      <p className="inline-error" role="alert">
        The price history could not be loaded: {error}
      </p>
    );
  }
  if (values === null) {
    return <p className="search-status">Loading the price history...</p>;
  }
  if (values.length === 0) {
    return (
      <p className="deck-list-empty">
        No price history yet. The first day is recorded with the next catalog update,
        then once a day while the backend runs.
      </p>
    );
  }

  const points = values.map((point) => ({ day: point.day, value: point.value }));
  const since = sinceDay(points, selected.days)!;
  const shown = values.filter((point) => point.day >= since);
  const latest = values[values.length - 1];
  const change = valueChange(points, selected.days);
  const current = movers[period];

  return (
    <div className="price-history">
      <div className="price-history-periods" role="radiogroup" aria-label="Period">
        {PERIODS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={period === item.key}
            className={period === item.key ? "selected" : undefined}
            onClick={() => setPeriod(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="deck-stat-tiles">
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Value on {formatDay(latest.day)}</span>
          <strong className="deck-stat-value">{formatEuro(latest.value)}</strong>
          <small>
            {latest.copies.toLocaleString(APP_LOCALE)} copies
            {latest.unpriced > 0 ? `; ${latest.unpriced.toLocaleString(APP_LOCALE)} without a price left out` : ""}.
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">
            Change {selected.days === null ? "since the first day" : `over ${selected.label}`}
          </span>
          {change ? (
            <>
              <strong className={`deck-stat-value portfolio-change ${tone(change.change)}`}>
                {formatChange(change.change)}
              </strong>
              <small>
                {formatPercent(change.percent)} since {formatDay(change.since)}
                {selected.days !== null && change.since === values[0].day
                  ? ", the first day recorded"
                  : ""}
                ; copies added or removed count too
              </small>
            </>
          ) : (
            <>
              <strong className="deck-stat-value">–</strong>
              <small>One day so far: a change needs a second.</small>
            </>
          )}
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Days recorded</span>
          <strong className="deck-stat-value">{values.length.toLocaleString(APP_LOCALE)}</strong>
          <small>
            Since {formatDay(values[0].day)}: one a day while the backend runs. Days without
            it are gaps the line spans.
          </small>
        </div>
      </div>

      <section className="deck-chart" aria-labelledby="price-history-chart">
        <h3 id="price-history-chart">Collection value</h3>
        <p className="deck-chart-note">
          Each day&apos;s market prices of your copies, from {formatDay(shown[0].day)} to{" "}
          {formatDay(latest.day)}
        </p>
        <LineChart
          label="Collection value"
          series={[{ key: "value", label: "Collection value", color: VALUE_COLOR, points: shown }]}
          formatValue={formatEuro}
          formatDay={formatDay}
        />
      </section>

      <section className="deck-chart price-movers" aria-labelledby="price-movers-title">
        <h3 id="price-movers-title">Biggest movers</h3>
        <p className="deck-chart-note">
          {current?.since && current.day
            ? `What your copies gained or lost from ${formatDay(current.since)} to ${formatDay(current.day)}, by printing and finish`
            : "What your copies gained or lost, by printing and finish"}
        </p>
        {moversError ? (
          <p className="inline-error" role="alert">
            {moversError}
          </p>
        ) : !current ? (
          <p className="search-status">Loading...</p>
        ) : (
          <div className="price-movers-lists">
            <MoverList
              title="Gained most"
              movers={current.gainers}
              empty={current.since ? "No card gained." : "A second day is needed."}
            />
            <MoverList
              title="Lost most"
              movers={current.losers}
              empty={current.since ? "No card lost." : "A second day is needed."}
            />
          </div>
        )}
      </section>
    </div>
  );
}
