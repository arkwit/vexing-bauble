// Printing proxies (AP 5.1): cards at their real size, 63 × 88 mm, three by
// three on a page, with crop marks in the margins to cut them out by. All
// measures in millimetres.
import type { ProxyCard, ProxyFace } from "./actions";

export const CARD = { width: 63, height: 88 };
const COLUMNS = 3;
const ROWS = 3;
export const PER_PAGE = COLUMNS * ROWS;
/** What a gap must leave to the paper's edge, which printers cannot reach. */
const MIN_MARGIN = 5;
const MARK_OFFSET = 1;
const MARK_LENGTH = 5;

export interface Paper {
  key: "a4" | "letter";
  label: string;
  width: number;
  height: number;
  /** For CSS's @page size. */
  css: string;
}

export const PAPERS: Record<Paper["key"], Paper> = {
  a4: { key: "a4", label: "A4", width: 210, height: 297, css: "A4" },
  letter: { key: "letter", label: "Letter", width: 215.9, height: 279.4, css: "letter" },
};

export interface Mark {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SheetLayout {
  /** Top left corner of each card, row by row. */
  slots: { x: number; y: number }[];
  marks: Mark[];
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The largest gap between cards, in half millimetres. */
export function maxGap(paper: Paper) {
  const across = (paper.width - COLUMNS * CARD.width - 2 * MIN_MARGIN) / (COLUMNS - 1);
  const down = (paper.height - ROWS * CARD.height - 2 * MIN_MARGIN) / (ROWS - 1);
  return Math.max(0, Math.floor(Math.min(across, down) * 2) / 2);
}

export function sheetLayout(paper: Paper, requestedGap: number): SheetLayout {
  const gap = Math.min(Math.max(0, requestedGap), maxGap(paper));
  const left = (paper.width - COLUMNS * CARD.width - (COLUMNS - 1) * gap) / 2;
  const top = (paper.height - ROWS * CARD.height - (ROWS - 1) * gap) / 2;
  const columns = Array.from({ length: COLUMNS }, (_, index) => round(left + index * (CARD.width + gap)));
  const rows = Array.from({ length: ROWS }, (_, index) => round(top + index * (CARD.height + gap)));
  const slots = rows.flatMap((y) => columns.map((x) => ({ x, y })));

  // Every card edge, once: without a gap, neighbours share theirs.
  const edges = (starts: number[], size: number) =>
    [...new Set(starts.flatMap((start) => [start, round(start + size)]))].sort((a, b) => a - b);
  const right = round(columns[COLUMNS - 1] + CARD.width);
  const bottom = round(rows[ROWS - 1] + CARD.height);
  const across = Math.min(MARK_LENGTH, left - MARK_OFFSET - 1);
  const down = Math.min(MARK_LENGTH, top - MARK_OFFSET - 1);
  const marks: Mark[] = [];
  for (const x of edges(columns, CARD.width)) {
    marks.push(
      { x1: x, y1: round(rows[0] - MARK_OFFSET - down), x2: x, y2: round(rows[0] - MARK_OFFSET) },
      { x1: x, y1: round(bottom + MARK_OFFSET), x2: x, y2: round(bottom + MARK_OFFSET + down) }
    );
  }
  for (const y of edges(rows, CARD.height)) {
    marks.push(
      { x1: round(columns[0] - MARK_OFFSET - across), y1: y, x2: round(columns[0] - MARK_OFFSET), y2: y },
      { x1: round(right + MARK_OFFSET), y1: y, x2: round(right + MARK_OFFSET + across), y2: y }
    );
  }
  return { slots, marks };
}

/** A card on the print list: which printing, how many copies. */
export interface PrintItem {
  printing_id: number;
  quantity: number;
}

export const MAX_QUANTITY = 99;

/** Every face to print, in list order: each copy of a double-faced card as
 * its front and back. Cards without an image, or not loaded yet, are left
 * out. */
export function printFaces(items: PrintItem[], cards: ReadonlyMap<number, ProxyCard>): ProxyFace[] {
  return items.flatMap((item) => {
    const faces = cards.get(item.printing_id)?.faces ?? [];
    return Array.from({ length: item.quantity }, () => faces).flat();
  });
}

/** Nine to a page. */
export function sheets<T>(faces: T[]): T[][] {
  const pages: T[][] = [];
  for (let start = 0; start < faces.length; start += PER_PAGE) {
    pages.push(faces.slice(start, start + PER_PAGE));
  }
  return pages;
}

/** Adds cards to the list; a printing already on it gets the copies added. */
export function addToPrintList(list: PrintItem[], added: PrintItem[]): PrintItem[] {
  const next = list.map((item) => ({ ...item }));
  for (const item of added) {
    const known = next.find((candidate) => candidate.printing_id === item.printing_id);
    if (known) {
      known.quantity = Math.min(MAX_QUANTITY, known.quantity + item.quantity);
    } else {
      next.push({ printing_id: item.printing_id, quantity: Math.min(MAX_QUANTITY, item.quantity) });
    }
  }
  return next;
}

/** The list as stored in the browser; whatever is not a card is dropped,
 * a printing there twice is there once. */
export function readPrintList(stored: string | null): PrintItem[] {
  if (!stored) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(stored);
    if (!Array.isArray(value)) {
      return [];
    }
    return addToPrintList(
      [],
      value
        .filter(
          (item): item is PrintItem =>
            typeof item === "object" &&
            item !== null &&
            Number.isInteger(item.printing_id) &&
            Number.isInteger(item.quantity) &&
            item.quantity > 0
        )
        .map((item) => ({ printing_id: item.printing_id, quantity: item.quantity }))
    );
  } catch {
    return [];
  }
}

/** Whether two lists hold the same printings, as many of each. */
export function sameList(left: PrintItem[], right: PrintItem[]) {
  const count = (list: PrintItem[]) =>
    JSON.stringify(
      addToPrintList([], list)
        .map((item) => [item.printing_id, item.quantity])
        .sort((a, b) => a[0] - b[0])
    );
  return count(left) === count(right);
}
