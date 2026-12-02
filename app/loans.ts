// How lent cards are described: "Lent to Max since 20.11.2026".
import { APP_LOCALE } from "./locale";
import type { Location } from "./actions";

/** A date like "2026-11-20" as "20.11.2026" (APP_LOCALE), without time zone shifts. */
export function formatLoanDate(isoDate: string | null | undefined) {
  if (!isoDate) {
    return "";
  }
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(APP_LOCALE, {
    dateStyle: "medium",
  });
}

export function describeLoan(
  loan: Pick<Location, "borrower" | "lent_at" | "name">
) {
  const since = formatLoanDate(loan.lent_at);
  return `Lent to ${loan.borrower ?? loan.name}${since ? ` since ${since}` : ""}`;
}

/** For comparing borrowers as the backend does (Python's casefold()): going
 * through upper case folds "ß" to "ss" as well. */
export function foldCase(text: string) {
  return text.trim().toUpperCase().toLowerCase();
}

/** After lending: the backend decided whether the copies joined an open loan,
 * which then keeps its date. */
export function lendNotice(
  loan: Pick<Location, "borrower" | "lent_at" | "name">,
  copies: number,
  joined: boolean
) {
  const lent = `Lent ${copies.toLocaleString(APP_LOCALE)} ${copies === 1 ? "copy" : "copies"} to ${
    loan.borrower ?? loan.name
  }`;
  if (!joined) {
    return `${lent}.`;
  }
  const since = formatLoanDate(loan.lent_at);
  return `${lent}, added to the open loan${since ? ` since ${since}` : ""}.`;
}

/** Today as "YYYY-MM-DD" in local time, for date inputs. */
export function today(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
