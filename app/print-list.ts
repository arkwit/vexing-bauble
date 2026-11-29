"use client";

// The print list as kept in this browser, and sending cards to it from
// elsewhere in the app (AP 5.2).
import { chooseProxyPrintings } from "./actions";
import { readStored, store } from "./browser-store";
import {
  linesToPrintItems,
  listToPutAside,
  readPrintSource,
  type PrintLine,
  type PrintOrigin,
  type SentItem,
} from "./print-jobs";
import { addToPrintList, readPrintList, type PrintItem } from "./print-sheet";

export const PRINT_LIST_KEY = "vexing-bauble:print-list";
/** Lists replaced by one sent from elsewhere, to add back. */
export const PREVIOUS_LIST_KEY = "vexing-bauble:print-list-previous";
export const PRINT_SOURCE_KEY = "vexing-bauble:print-source";

/** Requests in parts, below the backend's limits (2000 a request). */
export function inParts<T>(items: T[], size = 1000): T[][] {
  const parts: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    parts.push(items.slice(start, start + size));
  }
  return parts;
}

/** The print list as stored now, not as last rendered: a lookup may have
 * taken a while, and another tab may have changed it meanwhile. */
export function currentPrintList() {
  return readPrintList(readStored(PRINT_LIST_KEY));
}

/** Changes the list as stored now. An emptied list forgets where it came
 * from, so that a list made anew is not taken for the deck's. */
export function updatePrintList(change: (list: PrintItem[]) => PrintItem[]) {
  const next = change(currentPrintList());
  store(PRINT_LIST_KEY, JSON.stringify(next));
  if (next.length === 0) {
    store(PRINT_SOURCE_KEY, "");
  }
  return next;
}

/** Puts exactly these cards on the print list. The list there is put aside,
 * unless it is as it was sent (see listToPutAside). */
export function sendToPrint(items: SentItem[], origin: PrintOrigin, skipped: string[] = []) {
  const aside = listToPutAside(
    currentPrintList(),
    readPrintList(readStored(PREVIOUS_LIST_KEY)),
    readPrintSource(readStored(PRINT_SOURCE_KEY))
  );
  store(PREVIOUS_LIST_KEY, aside.length > 0 ? JSON.stringify(aside) : "");
  store(
    PRINT_LIST_KEY,
    JSON.stringify(addToPrintList([], items.map(({ printing_id, quantity }) => ({ printing_id, quantity }))))
  );
  store(PRINT_SOURCE_KEY, JSON.stringify({ ...origin, id: Date.now(), skipped, sent: items }));
}

/** Chooses a printing for each line by its card (the listed one, else the
 * one you own most copies of, else the latest to play with) and sends
 * them; returns how many cards. */
export async function sendLinesToPrint(lines: PrintLine[], origin: PrintOrigin) {
  const open = lines.filter((line) => line.printingId === null);
  const chosen: (number | null)[] = [];
  for (const part of inParts(open)) {
    chosen.push(...(await chooseProxyPrintings(part.map((line) => ({ card_id: line.cardId })))));
  }
  const { items, unknown } = linesToPrintItems(lines, chosen);
  if (items.length === 0) {
    throw new Error("The catalog has no printing of these cards to print.");
  }
  sendToPrint(items, origin, unknown);
  return items.reduce((total, item) => total + item.quantity, 0);
}
