// The trade list (AP 6.3): copies to trade or sell. Copies you marked, and
// surplus: free copies (in storage or unassigned) beyond what the deck lists
// need and how many you keep of each card. Decided 29.11.2026: by default you
// keep none, the most valuable copies are offered first (the cheapest stay),
// and what decks need is what "Build deck" gathers (not the maybeboard).
// Basic lands are never surplus and proxies never trade.
import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { DeckNeed, Location } from "./actions";
import { isBasicLand, PROXY_FINISH } from "./deck-view";
import { getCurrentEuroPrice } from "./pricing";

export interface TradeRow {
  copy: OwnedCopy;
  card: Card;
  printing: Printing;
  /** Market price of the copy in its finish; null: none known. */
  price: number | null;
  /** "marked" by you, or "surplus". */
  reason: "marked" | "surplus";
  /** Your real copies of the card (lent ones too) and what the deck lists
   * need of it. */
  owned: number;
  needed: number;
  locationName: string;
}

export function tradeList(collection: Card[], locations: Location[], needs: DeckNeed[], keep: number): TradeRow[] {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const needed = new Map<number, number>();
  for (const need of needs) {
    needed.set(need.card_id, (needed.get(need.card_id) ?? 0) + need.quantity);
  }
  const rows: TradeRow[] = [];
  for (const card of collection) {
    const real = card.printings.flatMap((printing) =>
      printing.copies.filter((copy) => copy.finish !== PROXY_FINISH).map((copy) => ({ copy, printing }))
    );
    const row = ({ copy, printing }: (typeof real)[number], reason: TradeRow["reason"]): TradeRow => ({
      copy,
      card,
      printing,
      price: getCurrentEuroPrice(copy.finish, {
        eur: printing.eur_price,
        eur_foil: printing.eur_foil_price,
        eur_etched: printing.eur_etched_price,
      }),
      reason,
      owned: real.length,
      needed: needed.get(card.id) ?? 0,
      locationName: (copy.location_id !== null && byId.get(copy.location_id)?.name) || "Unassigned",
    });
    const marked = real.filter(({ copy }) => copy.for_trade).map((item) => row(item, "marked"));
    // In storage or unassigned: not in a deck, not lent.
    const free = real.filter(
      ({ copy }) =>
        !copy.for_trade && (copy.location_id === null || byId.get(copy.location_id)?.kind === "storage")
    );
    const surplus = isBasicLand(card.type_line)
      ? 0
      : Math.max(0, real.length - (needed.get(card.id) ?? 0) - Math.max(0, keep) - marked.length);
    const offered = free
      .map((item) => row(item, "surplus"))
      .sort(byValue)
      .slice(0, surplus);
    rows.push(...marked, ...offered);
  }
  return rows.sort((a, b) => byValue(a, b) || a.card.name.localeCompare(b.card.name));
}

/** The most valuable first, copies without a price last; then by copy. */
function byValue(a: { price: number | null; copy: OwnedCopy }, b: { price: number | null; copy: OwnedCopy }) {
  return (b.price ?? -1) - (a.price ?? -1) || a.copy.id - b.copy.id;
}

const FINISH_MARKS: Record<string, string> = { Foil: " *F*", Etched: " *E*" };

/** "2 Sol Ring (C21) 263", foils marked "*F*": one line per printing and
 * finish, as shops and Moxfield read lists. */
export function tradeText(rows: TradeRow[]) {
  const lines = new Map<string, { count: number; text: string }>();
  for (const { card, printing, copy } of rows) {
    const text = `${card.name} (${printing.set_code.toUpperCase()}) ${printing.collector_number}${FINISH_MARKS[copy.finish] ?? ""}`;
    const line = lines.get(text) ?? { count: 0, text };
    line.count += 1;
    lines.set(text, line);
  }
  return [...lines.values()].map((line) => `${line.count} ${line.text}\n`).join("");
}

const csvField = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** One row per copy, for a spreadsheet. */
export function tradeCsv(rows: TradeRow[]) {
  const header = "Quantity,Name,Set,Collector number,Finish,Condition,Language,Location,Price EUR";
  return [
    header,
    ...rows.map(({ card, printing, copy, locationName, price }) =>
      [
        "1",
        card.name,
        printing.set_code.toUpperCase(),
        printing.collector_number,
        copy.finish,
        copy.condition,
        copy.language,
        locationName,
        price === null ? "" : price.toFixed(2),
      ]
        .map(csvField)
        .join(",")
    ),
  ].join("\n");
}

/** The card's search on Cardmarket, to see what it sells for. */
export function cardmarketUrl(name: string) {
  return `https://www.cardmarket.com/de/Magic/Products/Search?searchString=${encodeURIComponent(name)}`;
}
