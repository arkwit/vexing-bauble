"use client";

// The print list as kept in this browser, and sending cards to it from
// elsewhere in the app (AP 5.2).
import { resolveCards } from "./actions";
import { readStored, store } from "./browser-store";
import {
  linesToPrintItems,
  type PrintLine,
  type PrintOrigin,
  type PrintSource,
} from "./print-jobs";
import { readPrintList, type PrintItem } from "./print-sheet";

export const PRINT_LIST_KEY = "vexing-bauble:print-list";
/** A list replaced by one sent from elsewhere, to add back. */
export const PREVIOUS_LIST_KEY = "vexing-bauble:print-list-previous";
export const PRINT_SOURCE_KEY = "vexing-bauble:print-source";

/** Puts exactly these cards on the print list; what was on it is put aside. */
export function sendToPrint(items: PrintItem[], source: PrintSource) {
  const current = readPrintList(readStored(PRINT_LIST_KEY));
  if (current.length > 0) {
    store(PREVIOUS_LIST_KEY, JSON.stringify(current));
  }
  store(PRINT_LIST_KEY, JSON.stringify(items));
  store(PRINT_SOURCE_KEY, JSON.stringify(source));
}

/** Finds a printing for each line (the listed one, else the one you own
 * most copies of, else the latest) and sends them; returns how many cards. */
export async function sendLinesToPrint(lines: PrintLine[], origin: PrintOrigin) {
  const open = lines.filter((line) => line.printingId === null);
  const matches =
    open.length > 0
      ? await resolveCards(open.map((line) => ({ name: line.name, set_code: null, collector_number: null })))
      : [];
  const { items, unknown } = linesToPrintItems(lines, matches);
  if (items.length === 0) {
    throw new Error("The catalog has no printing of these cards to print.");
  }
  sendToPrint(items, { ...origin, skipped: unknown });
  return items.reduce((total, item) => total + item.quantity, 0);
}
