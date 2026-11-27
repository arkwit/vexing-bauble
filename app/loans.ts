// How lent cards are described: "Lent to Max since 20 Nov 2026".
import type { Location } from "./actions";

/** A date like "2026-11-20" in the reader's format, without time zone shifts. */
export function formatLoanDate(isoDate: string | null | undefined) {
  if (!isoDate) {
    return "";
  }
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    dateStyle: "medium",
  });
}

export function describeLoan(
  loan: Pick<Location, "borrower" | "lent_at" | "name">
) {
  const since = formatLoanDate(loan.lent_at);
  return `Lent to ${loan.borrower ?? loan.name}${since ? ` since ${since}` : ""}`;
}

/** Today as "YYYY-MM-DD" in local time, for date inputs. */
export function today(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
