// CSV exports of the whole collection: ManaBox's format, which this app (and
// ManaBox) imports again without duplicates, and Moxfield's collection format.
import type { Card, OwnedCopy, Printing } from "@/types/card";
import {
  languageCode,
  normalizeCondition,
  normalizeFinish,
  normalizeLanguage,
} from "./manabox-csv";

export type LocationName = { id: number; name: string; kind?: string };

type Entry = { card: Card; printing: Printing; copy: OwnedCopy };

/** The columns of a ManaBox collection export, in ManaBox's order. */
export const MANABOX_COLUMNS = [
  "Binder Name",
  "Binder Type",
  "Name",
  "Set code",
  "Set name",
  "Collector number",
  "Foil",
  "Rarity",
  "Quantity",
  "ManaBox ID",
  "Scryfall ID",
  "Purchase price",
  "Misprint",
  "Altered",
  "Signed",
  "Condition",
  "Language",
  "Proxy",
  "Purchase price currency",
  "Added",
] as const;

/**
 * Moxfield's collection columns. Moxfield matches them by name; "Tags" and
 * "Last Modified" are left out, as the app has nothing to put there.
 */
export const MOXFIELD_COLUMNS = [
  "Count",
  "Tradelist Count",
  "Name",
  "Edition",
  "Condition",
  "Language",
  "Foil",
  "Collector Number",
  "Alter",
  "Proxy",
  "Purchase Price",
] as const;

const PROXY = "Paper/Proxy";

function text(value: unknown) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function csvCell(value: string) {
  return /[",\r\n]|^\s|\s$/.test(value)
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

/** Prices with two decimals, so "1.234" is never read back as 1,234. */
export function formatPrice(value: OwnedCopy["purchase_price"]) {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

/**
 * One row per group of copies whose cells are identical, with the group's
 * size in `countColumn`. Rows follow the collection's order.
 */
function exportCsv(
  collection: Card[],
  columns: readonly string[],
  countColumn: string,
  describe: (entry: Entry) => Record<string, string>
) {
  const groups = new Map<string, { cells: string[]; count: number }>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const values = describe({ card, printing, copy });
        const cells = columns.map((column) =>
          column === countColumn ? "" : (values[column] ?? "")
        );
        const key = JSON.stringify(cells);
        const group = groups.get(key);
        if (group) {
          group.count += 1;
        } else {
          groups.set(key, { cells, count: 1 });
        }
      }
    }
  }

  const countIndex = columns.indexOf(countColumn);
  const rows = [...groups.values()].map(({ cells, count }) =>
    cells.map((cell, index) => (index === countIndex ? String(count) : cell))
  );
  return [columns, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")
    .concat("\r\n");
}

/**
 * ManaBox writes conditions in snake case ("near_mint", "excellent"). The
 * app's own grades become "lightly_played" etc., which the import reads back
 * as the same grade.
 */
function manaBoxCondition(condition: string) {
  return normalizeCondition(text(condition))
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function manaBoxFoil(finish: string) {
  switch (finish) {
    case "Foil":
      return "foil";
    case "Etched":
      return "etched";
    default:
      return "normal";
  }
}

// ManaBox calls every place a "binder"; its Binder Type is binder, deck or list.
export function toManaBoxCsv(collection: Card[], locations: LocationName[]) {
  const byId = new Map(locations.map((location) => [location.id, location]));

  return exportCsv(collection, MANABOX_COLUMNS, "Quantity", ({ card, printing, copy }) => {
    const finish = normalizeFinish(text(copy.finish));
    const location =
      copy.location_id == null ? undefined : byId.get(copy.location_id);
    return {
      "Binder Name": location?.name ?? "",
      "Binder Type": location
        ? location.kind === "deck"
          ? "deck"
          : "binder"
        : "",
      Name: card.name,
      "Set code": printing.set_code.toUpperCase(),
      "Set name": printing.set_name ?? "",
      "Collector number": printing.collector_number,
      Foil: manaBoxFoil(finish),
      Rarity: printing.rarity ?? "",
      "ManaBox ID": "",
      "Scryfall ID": printing.scryfall_id,
      "Purchase price": formatPrice(copy.purchase_price),
      Misprint: "false",
      Altered: "false",
      Signed: "false",
      Condition: manaBoxCondition(copy.condition),
      Language: languageCode(text(copy.language)),
      Proxy: finish === PROXY ? "true" : "false",
      "Purchase price currency": "EUR",
      Added: copy.purchase_date ?? "",
    };
  });
}

// Moxfield grades like TCGplayer. ManaBox's Cardmarket grades are converted
// the usual way: one step better there is one grade down here.
const MOXFIELD_CONDITIONS: Record<string, string> = {
  mint: "Mint",
  near_mint: "Near Mint",
  excellent: "Near Mint",
  good: "Lightly Played",
  lightly_played: "Lightly Played",
  light_played: "Moderately Played",
  moderately_played: "Moderately Played",
  played: "Heavily Played",
  heavily_played: "Heavily Played",
  poor: "Damaged",
  damaged: "Damaged",
};

function moxfieldCondition(condition: string) {
  const grade = manaBoxCondition(condition);
  return MOXFIELD_CONDITIONS[grade] ?? normalizeCondition(text(condition));
}

export function toMoxfieldCsv(collection: Card[]) {
  return exportCsv(collection, MOXFIELD_COLUMNS, "Count", ({ card, printing, copy }) => {
    const finish = normalizeFinish(text(copy.finish));
    return {
      "Tradelist Count": "0",
      Name: card.name,
      Edition: printing.set_code.toLowerCase(),
      Condition: moxfieldCondition(copy.condition),
      Language: normalizeLanguage(text(copy.language)) || "English",
      Foil: finish === "Foil" ? "foil" : finish === "Etched" ? "etched" : "",
      "Collector Number": printing.collector_number,
      Alter: "False",
      Proxy: finish === PROXY ? "True" : "False",
      "Purchase Price": formatPrice(copy.purchase_price),
    };
  });
}

/** E.g. "vexing-bauble-manabox-2026-11-26.csv", in local time. */
export function exportFileName(kind: string, now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `vexing-bauble-${kind}-${date}.csv`;
}
