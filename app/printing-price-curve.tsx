"use client";

import { useEffect, useState } from "react";
import { getPrintingPrices, type PricePoint } from "./actions";
import LineChart, { type LineSeries } from "./components/line-chart";
import { formatEuro } from "./deck-stats";
import { formatDay } from "./price-history-view";

// The first three categorical slots, validated together on the chart
// surface (all pairs): blue, orange, aqua.
const FINISHES = [
  { key: "eur", label: "Nonfoil", color: "#338ced" },
  { key: "eur_foil", label: "Foil", color: "#e76624" },
  { key: "eur_etched", label: "Etched", color: "#00a888" },
] as const;

/** A printing's prices day by day, one line per finish it has a price in
 * (AP 6.1). */
export default function PrintingPriceCurve({ printingId }: { printingId: number }) {
  const [prices, setPrices] = useState<PricePoint[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getPrintingPrices(printingId).then(
      (loaded) => active && setPrices(loaded),
      (loadError) => active && setError(loadError instanceof Error ? loadError.message : String(loadError))
    );
    return () => {
      active = false;
    };
  }, [printingId]);

  // A line for each finish the printing ever had a price in.
  const series: LineSeries[] = prices
    ? FINISHES.filter((finish) => prices.some((point) => point[finish.key] !== null)).map(
        (finish) => ({
          key: finish.key,
          label: finish.label,
          color: finish.color,
          points: prices.map((point) => ({ day: point.day, value: point[finish.key] })),
        })
      )
    : [];

  return (
    <section className="card-price-curve" aria-labelledby={`price-curve-${printingId}`}>
      <h3 id={`price-curve-${printingId}`}>Price history</h3>
      {error ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : prices === null ? (
        <p className="deck-chart-note">Loading...</p>
      ) : series.length === 0 ? (
        <p className="deck-chart-note">
          No prices recorded yet: they start with the next catalog update, once a day while
          the backend runs.
        </p>
      ) : (
        <>
          <p className="deck-chart-note">
            Market price per copy, {prices.length === 1 ? "one day so far" : `${prices.length} days`} from{" "}
            {formatDay(prices[0].day)}
          </p>
          <LineChart
            label="Price history"
            series={series}
            formatValue={formatEuro}
            formatDay={formatDay}
            height={180}
          />
        </>
      )}
    </section>
  );
}
