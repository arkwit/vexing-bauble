// Price history (AP 6.1): how values changed over the days the backend
// recorded, and the geometry of the line charts that show it.

export interface DayValue {
  /** "2026-11-28" */
  day: string;
  value: number;
}

const DAY_MS = 86_400_000;

/** Days since 1970: for spacing days on a time axis and going back n days. */
export const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/** The day a period starts from: the last day at least `days` before the
 * latest, else the first (a short history); null `days`: the first day. */
export function sinceDay(points: DayValue[], days: number | null): string | null {
  if (points.length === 0) {
    return null;
  }
  if (days === null) {
    return points[0].day;
  }
  const target = dayNumber(points[points.length - 1].day) - days;
  return ([...points].reverse().find((point) => dayNumber(point.day) <= target) ?? points[0]).day;
}

/** The latest value against the one `days` before (see sinceDay). */
export function valueChange(points: DayValue[], days: number | null) {
  if (points.length < 2) {
    return null;
  }
  const latest = points[points.length - 1];
  const since = sinceDay(points, days)!;
  const base = points.find((point) => point.day === since)!;
  const change = latest.value - base.value;
  return {
    since,
    then: base.value,
    now: latest.value,
    change,
    percent: base.value !== 0 ? (change / base.value) * 100 : null,
  };
}

/** About `count` steps of 1, 2, 2.5 or 5 times a power of ten, from below
 * the smallest value to above the largest. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [];
  }
  if (min === max) {
    const room = Math.abs(min) * 0.05 || 1;
    [min, max] = [min - room, max + room];
  }
  // Tolerances: 2.1 - 1.9 is a hair over 0.2 in floating point.
  const raw = ((max - min) / count) * (1 - 1e-9);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((size) => size >= raw)!;
  const ticks: number[] = [];
  const first = Math.floor(min / step + 1e-9) * step;
  for (let index = 0; first + index * step <= max + step * 1e-9; index += 1) {
    ticks.push(Number((first + index * step).toFixed(10)));
  }
  if (ticks[ticks.length - 1] < max) {
    ticks.push(Number((ticks[ticks.length - 1] + step).toFixed(10)));
  }
  return ticks;
}

/** An SVG path through the points; it breaks where a value is missing. */
export function linePath(points: { x: number; y: number | null }[]) {
  let path = "";
  let drawing = false;
  for (const { x, y } of points) {
    if (y === null) {
      drawing = false;
      continue;
    }
    path += `${drawing ? "L" : "M"}${round(x)} ${round(y)}`;
    drawing = true;
  }
  return path;
}

const round = (value: number) => Math.round(value * 100) / 100;
