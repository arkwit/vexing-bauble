"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { dayNumber, linePath, niceTicks } from "../price-history";

export interface LineSeries {
  key: string;
  label: string;
  /** A validated series color (see globals.css, price charts). */
  color: string;
  /** Per day; null: no value that day, the line breaks. */
  points: { day: string; value: number | null }[];
}

type LineChartProps = {
  series: LineSeries[];
  /** Names the chart, e.g. for the table view. */
  label: string;
  formatValue: (value: number) => string;
  formatDay: (day: string) => string;
  height?: number;
};

const MARGIN = { top: 14, right: 16, bottom: 28, left: 76 };
/** Room for the labels at the lines' ends. */
const END_LABELS = 112;
/** Lines with this many points or fewer show a marker on each. */
const MARKERS = 31;

/**
 * Lines over days on a time axis: 2px lines, recessive grid, a crosshair
 * with every series' value at the day nearest the pointer (or chosen with
 * the arrow keys), a legend from two series on, and the values as a table
 * for screen readers.
 */
export default function LineChart({
  series,
  label,
  formatValue,
  formatDay,
  height = 220,
}: LineChartProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(260, Math.round(entry.contentRect.width)))
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const days = useMemo(
    () => [...new Set(series.flatMap((line) => line.points.map((point) => point.day)))].sort(),
    [series]
  );
  const values = series.flatMap((line) =>
    line.points.map((point) => point.value).filter((value): value is number => value !== null)
  );
  if (days.length === 0 || values.length === 0) {
    return null;
  }
  const valueOf = (line: LineSeries, day: string) =>
    line.points.find((point) => point.day === day)?.value ?? null;

  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const ends = series
    .map((line) => {
      const last = [...line.points].reverse().find((point) => point.value !== null);
      return last ? { line, day: last.day, value: last.value! } : null;
    })
    .filter((end) => end !== null);
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const y = (value: number) => MARGIN.top + plotHeight - ((value - low) / (high - low)) * plotHeight;
  // Labels at the ends unless two would collide or the plot would get too
  // narrow (a phone); then legend and tooltip carry the values.
  const endYs = ends.map((end) => y(end.value)).sort((a, b) => a - b);
  const endLabels =
    series.length <= 4 &&
    width - MARGIN.left - MARGIN.right - END_LABELS >= 240 &&
    endYs.every((value, index) => index === 0 || value - endYs[index - 1] >= 14);
  const plotWidth = width - MARGIN.left - MARGIN.right - (endLabels ? END_LABELS : 0);
  const [first, last] = [dayNumber(days[0]), dayNumber(days[days.length - 1])];
  const x = (day: string) =>
    MARGIN.left + (last === first ? plotWidth / 2 : ((dayNumber(day) - first) / (last - first)) * plotWidth);
  const dayLabels = Math.max(2, Math.min(days.length, Math.floor(plotWidth / 96)));
  const labelDays = [
    ...new Set(
      Array.from({ length: dayLabels }, (_, index) =>
        days[Math.round((index * (days.length - 1)) / Math.max(1, dayLabels - 1))]
      )
    ),
  ];
  const activeDay = active === null ? null : days[active];

  function pick(clientX: number) {
    const box = frame.current?.getBoundingClientRect();
    if (!box) {
      return;
    }
    const pointer = clientX - box.left;
    let nearest = 0;
    days.forEach((day, index) => {
      if (Math.abs(x(day) - pointer) < Math.abs(x(days[nearest]) - pointer)) {
        nearest = index;
      }
    });
    setActive(nearest);
  }

  return (
    <div className="line-chart">
      {series.length >= 2 && (
        <p className="deck-chart-legend line-chart-legend" aria-hidden="true">
          {series.map((line) => (
            <span key={line.key} style={{ "--swatch": line.color } as React.CSSProperties}>
              {line.label}
            </span>
          ))}
        </p>
      )}
      <div
        ref={frame}
        className="line-chart-frame"
        tabIndex={0}
        role="group"
        aria-label={`${label}: use the arrow keys to read the values day by day`}
        onPointerMove={(event) => pick(event.clientX)}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((current) => current ?? days.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const step = event.key === "ArrowLeft" ? -1 : 1;
            setActive((current) =>
              Math.min(days.length - 1, Math.max(0, (current ?? days.length - 1) + step))
            );
          }
        }}
      >
        <svg width={width} height={height} aria-hidden="true">
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="line-chart-grid" x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(tick)} y2={y(tick)} />
              <text className="line-chart-axis" x={MARGIN.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                {formatValue(tick)}
              </text>
            </g>
          ))}
          {labelDays.map((day, index) => (
            <text
              key={day}
              className="line-chart-axis"
              x={x(day)}
              y={height - 8}
              textAnchor={
                labelDays.length === 1 ? "middle" : index === 0 ? "start" : index === labelDays.length - 1 ? "end" : "middle"
              }
            >
              {formatDay(day)}
            </text>
          ))}
          {activeDay && (
            <line className="line-chart-crosshair" x1={x(activeDay)} x2={x(activeDay)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
          )}
          {series.map((line) => {
            const points = line.points.map((point) => ({
              x: x(point.day),
              y: point.value === null ? null : y(point.value),
            }));
            const shown = points.filter((point) => point.y !== null);
            return (
              <g key={line.key}>
                <path className="line-chart-line" d={linePath(points)} stroke={line.color} />
                {(shown.length <= MARKERS ? shown : []).map((point, index) => (
                  <circle key={index} className="line-chart-marker" cx={point.x} cy={point.y!} r={4} fill={line.color} />
                ))}
              </g>
            );
          })}
          {activeDay &&
            series.map((line) => {
              const value = valueOf(line, activeDay);
              return value === null ? null : (
                <circle key={line.key} className="line-chart-marker active" cx={x(activeDay)} cy={y(value)} r={5} fill={line.color} />
              );
            })}
          {endLabels &&
            ends.map((end) => (
              <text
                key={end.line.key}
                className="line-chart-end"
                x={x(end.day) + 10}
                y={y(end.value)}
                dominantBaseline="middle"
              >
                {series.length > 1 ? `${end.line.label} ` : ""}
                {formatValue(end.value)}
              </text>
            ))}
        </svg>
        {activeDay && (
          <div
            // Beside the crosshair, on the side with more room.
            className={`line-chart-tooltip${x(activeDay) > width / 2 ? " left" : ""}`}
            style={{ left: x(activeDay), top: MARGIN.top }}
          >
            <span className="line-chart-tooltip-day">{formatDay(activeDay)}</span>
            {series.map((line) => {
              const value = valueOf(line, activeDay);
              return (
                <span key={line.key} className="line-chart-tooltip-row">
                  <span className="line-chart-key" style={{ background: line.color }} />
                  <strong>{value === null ? "–" : formatValue(value)}</strong>
                  <small>{line.label}</small>
                </span>
              );
            })}
          </div>
        )}
      </div>
      <div className="visually-hidden">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {series.map((line) => (
                <th key={line.key} scope="col">
                  {line.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day}>
                <th scope="row">{formatDay(day)}</th>
                {series.map((line) => {
                  const value = valueOf(line, day);
                  return <td key={line.key}>{value === null ? "–" : formatValue(value)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
