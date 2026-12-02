// The trade list (AP 6.3): copies to trade or sell. Copies you marked, and
// surplus: free copies (in storage or unassigned) beyond what the deck lists
// need and how many you keep of each card. Decided 29.11.2026: by default you
// keep none, the most valuable copies are offered first (the cheapest stay),
// and what decks need is what "Build deck" gathers (not the maybeboard).
// Basic lands are never surplus and proxies never trade.
import { compareText } from "./locale";
import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { DeckNeed, Location } from "./actions";
import { csvCell } from "./collection-export";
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
  const deckNeeds = new Map<string, number>();
  for (const need of needs) {
    needed.set(need.card_id, (needed.get(need.card_id) ?? 0) + need.quantity);
    const key = `${need.deck_id}:${need.card_id}`;
    deckNeeds.set(key, (deckNeeds.get(key) ?? 0) + need.quantity);
  }
  // In storage or unassigned: not in a deck, not lent.
  const isFree = (copy: OwnedCopy) =>
    copy.location_id === null || byId.get(copy.location_id)?.kind === "storage";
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
    // A deck's need is covered by copies in that deck, up to its need, and
    // otherwise only by free ones: a lent copy, or one in a deck that does
    // not list the card, is not at hand to build it.
    const inDecks = new Map<number, number>();
    for (const { copy } of real) {
      if (copy.location_id !== null && byId.get(copy.location_id)?.kind === "deck") {
        inDecks.set(copy.location_id, (inDecks.get(copy.location_id) ?? 0) + 1);
      }
    }
    const covered = [...inDecks].reduce(
      (total, [deckId, count]) => total + Math.min(count, deckNeeds.get(`${deckId}:${card.id}`) ?? 0),
      0
    );
    const free = real.filter(({ copy }) => isFree(copy));
    // Lent copies and copies in decks beyond their need count towards the
    // ones you keep.
    const others = real.length - covered - free.length;
    const reserved =
      Math.max(0, (needed.get(card.id) ?? 0) - covered) + Math.max(0, Math.max(0, keep) - others);
    const candidates = free.filter(({ copy }) => !copy.for_trade);
    const surplus = isBasicLand(card.type_line) ? 0 : Math.max(0, candidates.length - reserved);
    const offered = candidates
      .map((item) => row(item, "surplus"))
      .sort(byValue)
      .slice(0, surplus);
    rows.push(...marked, ...offered);
  }
  return rows.sort(byValue);
}

/** The most valuable first, copies without a price last; then by name and
 * copy. */
function byValue(a: TradeRow, b: TradeRow) {
  return (
    (b.price ?? -1) - (a.price ?? -1) ||
    compareText(a.card.name, b.card.name) ||
    a.copy.id - b.copy.id
  );
}

/** The copies of selected printings that "Mark for trade" changes: real
 * ones not marked yet (proxies never trade). */
export function copiesToMark(entries: { printing: Printing }[]) {
  return entries.flatMap(({ printing }) =>
    printing.copies.filter((copy) => copy.finish !== PROXY_FINISH && !copy.for_trade).map((copy) => copy.id)
  );
}

/** "2026-11-30" in the viewer's time zone, for file names. */
export function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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

/** A text cell as the collection export writes it, and never read as a
 * formula: "+2 Mace" would show as #NAME? in Excel. */
const csvField = (value: string) => csvCell(/^[=+\-@]/.test(value) ? `'${value}` : value);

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
