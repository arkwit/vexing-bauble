// What a deck page shows: the deck list grouped by primary category, how much
// of each entry is physically in the deck, and where the rest could come from.
import { compareText } from "./locale";
import type { Card } from "@/types/card";
import type { DeckEntryView, DeckView, Location } from "./actions";

/** The finish of printed proxies (AP 5.2). */
export const PROXY_FINISH = "Paper/Proxy";

/** Where copies of a card are, outside this deck. */
export interface CopySource {
  kind: "storage" | "unassigned" | "deck" | "lent";
  /** Location name, "Unassigned" or "Lent to Max". */
  name: string;
  count: number;
}

/**
 * in-deck: all copies are in the deck · available: the rest is free in a
 * storage location or unassigned · elsewhere: some sit in another deck or are
 * lent out · missing: not enough copies owned · basic: a basic land, always
 * available (ROADMAP, Leitprinzip 6).
 */
export type OwnershipStatus = "in-deck" | "available" | "elsewhere" | "missing" | "basic";

export interface DeckRow extends DeckEntryView {
  /** Copies of this card in the deck: given to the entries that count towards
   * the deck first, then to Sideboard and the like, each in list order. */
  inDeck: number;
  /** Of those, how many are proxies: real copies go first. */
  proxies: number;
  /** Of the proxies, how many stand in for a real copy that is free
   * elsewhere (not needed for a copy the deck lacks): the card is owned. */
  ownedProxies: number;
  /** Basic lands never count as missing (ROADMAP, Leitprinzip 6). */
  isBasic: boolean;
  /** Where the copies this entry lacks could come from, shared out between
   * entries the same way as `inDeck`. */
  sources: CopySource[];
  /** Copies this entry lacks that are nowhere in the collection. */
  notOwned: number;
  status: OwnershipStatus;
}

export interface DeckGroup {
  key: string;
  /** null: Uncategorized. */
  categoryId: number | null;
  name: string;
  countsInDeck: boolean;
  quantity: number;
  rows: DeckRow[];
}

export interface DeckSummary {
  groups: DeckGroup[];
  /** Cards in the list that count towards the deck (not Sideboard etc.). */
  listed: number;
  /** Copies physically in the deck. */
  copiesInDeck: number;
  /** Counting, non-basic cards the deck still lacks... */
  missing: number;
  /** ...of which this many are free in storage or unassigned, */
  available: number;
  /** this many in other decks or lent out, */
  elsewhere: number;
  /** and this many not owned at all. */
  notOwned: number;
}

export function isBasicLand(typeLine: string | null | undefined) {
  return /\bBasic\b/.test(typeLine ?? "");
}

const SOURCE_ORDER: CopySource["kind"][] = ["storage", "unassigned", "deck", "lent"];

/** Real copies of each card outside the deck, best place to take them from
 * first. Proxies are no copies you own (Build deck still offers them). */
function sourcesByCard(deck: DeckView, collection: Card[], locations: Location[]) {
  const inDeck = new Set(deck.copy_ids);
  const byId = new Map(locations.map((location) => [location.id, location]));
  const result = new Map<number, CopySource[]>();
  for (const card of collection) {
    const sources = new Map<string, CopySource>();
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (inDeck.has(copy.id) || copy.finish === PROXY_FINISH) {
          continue;
        }
        const location = copy.location_id === null ? undefined : byId.get(copy.location_id);
        const kind: CopySource["kind"] =
          copy.location_id === null
            ? "unassigned"
            : location?.kind === "deck"
              ? "deck"
              : location?.kind === "lent"
                ? "lent"
                : "storage";
        const name =
          kind === "unassigned"
            ? "Unassigned"
            : kind === "lent" && location?.borrower
              ? `Lent to ${location.borrower}`
              : (location?.name ?? "Another location");
        const key = `${kind}:${copy.location_id}`;
        const source = sources.get(key) ?? { kind, name, count: 0 };
        source.count += 1;
        sources.set(key, source);
      }
    }
    result.set(
      card.id,
      [...sources.values()].sort(
        (left, right) =>
          SOURCE_ORDER.indexOf(left.kind) - SOURCE_ORDER.indexOf(right.kind) ||
          right.count - left.count ||
          compareText(left.name, right.name)
      )
    );
  }
  return result;
}

export function summarizeDeck(
  deck: DeckView,
  collection: Card[],
  locations: Location[] = [],
  /** Also categories without cards, e.g. as places to drop cards into. */
  { keepEmpty = false }: { keepEmpty?: boolean } = {}
): DeckSummary {
  const inDeck = new Set(deck.copy_ids);
  // Copies of each card in the deck, real ones and proxies.
  const copiesByCard = new Map<number, { real: number; proxies: number }>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (inDeck.has(copy.id)) {
          const copies = copiesByCard.get(card.id) ?? { real: 0, proxies: 0 };
          copies[copy.finish === PROXY_FINISH ? "proxies" : "real"] += 1;
          copiesByCard.set(card.id, copies);
        }
      }
    }
  }
  const elsewhere = sourcesByCard(deck, collection, locations);

  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const primaryOf = (entry: DeckEntryView) =>
    entry.categories.find((item) => item.is_primary);
  /** 0: counts towards the deck, 1: only towards its price (a sideboard),
   * 2: neither (a maybeboard). */
  const priority = (entry: DeckEntryView) => {
    const primary = primaryOf(entry);
    const category = primary ? categories.get(primary.category_id) : undefined;
    return !category || category.counts_in_deck ? 0 : category.counts_in_price ? 1 : 2;
  };

  // A sideboard listed first must not take the main deck's copies, neither
  // those in the deck nor those it could get; a maybeboard not a sideboard's.
  const rows = new Map<number, DeckRow>();
  for (const pass of [0, 1, 2]) {
    for (const entry of deck.entries) {
      if (priority(entry) !== pass) {
        continue;
      }
      const copies = copiesByCard.get(entry.card_id) ?? { real: 0, proxies: 0 };
      const real = Math.min(copies.real, entry.quantity);
      const proxies = Math.min(copies.proxies, entry.quantity - real);
      const given = real + proxies;
      copiesByCard.set(entry.card_id, { real: copies.real - real, proxies: copies.proxies - proxies });

      const isBasic = isBasicLand(entry.type_line);
      let lacking = isBasic ? 0 : entry.quantity - given;
      const sources: CopySource[] = [];
      for (const source of elsewhere.get(entry.card_id) ?? []) {
        if (lacking === 0) {
          break;
        }
        const taken = Math.min(lacking, source.count);
        if (taken > 0) {
          source.count -= taken;
          lacking -= taken;
          sources.push({ ...source, count: taken });
        }
      }
      const status: OwnershipStatus = isBasic
        ? "basic"
        : given >= entry.quantity
          ? "in-deck"
          : lacking > 0
            ? "missing"
            : sources.some((source) => source.kind === "deck" || source.kind === "lent")
              ? "elsewhere"
              : "available";
      rows.set(entry.id, {
        ...entry,
        inDeck: given,
        proxies,
        ownedProxies: 0,
        isBasic,
        sources,
        notOwned: lacking,
        status,
      });
    }
  }
  // Proxies in the deck for cards you own a free real copy of, once the
  // lacking copies had theirs, in the same order.
  for (const pass of [0, 1, 2]) {
    for (const entry of deck.entries) {
      const row = rows.get(entry.id)!;
      if (priority(entry) !== pass || row.proxies === 0) {
        continue;
      }
      for (const source of elsewhere.get(entry.card_id) ?? []) {
        const taken = Math.min(row.proxies - row.ownedProxies, source.count);
        source.count -= taken;
        row.ownedProxies += taken;
      }
    }
  }

  const groups = new Map<string, DeckGroup>(
    [...deck.categories]
      .sort((left, right) => left.position - right.position)
      .map((category) => [
        `category:${category.id}`,
        {
          key: `category:${category.id}`,
          categoryId: category.id,
          name: category.name,
          countsInDeck: category.counts_in_deck,
          quantity: 0,
          rows: [],
        },
      ])
  );
  const uncategorized: DeckGroup = {
    key: "uncategorized",
    categoryId: null,
    name: "Uncategorized",
    countsInDeck: true,
    quantity: 0,
    rows: [],
  };

  const totals = { listed: 0, missing: 0, available: 0, elsewhere: 0, notOwned: 0 };
  for (const entry of deck.entries) {
    const row = rows.get(entry.id)!;
    const primary = primaryOf(entry);
    const group =
      (primary && groups.get(`category:${primary.category_id}`)) || uncategorized;
    group.rows.push(row);
    group.quantity += entry.quantity;

    if (priority(entry) === 0) {
      totals.listed += entry.quantity;
      if (!row.isBasic) {
        totals.missing += entry.quantity - row.inDeck;
        totals.notOwned += row.notOwned;
        for (const source of row.sources) {
          const free = source.kind === "storage" || source.kind === "unassigned";
          totals[free ? "available" : "elsewhere"] += source.count;
        }
      }
    }
  }

  return {
    groups: [
      ...[...groups.values()].filter((group) => keepEmpty || group.rows.length > 0),
      ...(uncategorized.rows.length > 0 ? [uncategorized] : []),
    ],
    copiesInDeck: deck.copy_ids.length,
    ...totals,
  };
}

/** The short status of a row, e.g. "in deck", "in Binder", "2 not owned". */
export function statusLabel(row: DeckRow) {
  const first = row.sources.find((source) =>
    row.status === "elsewhere" ? source.kind === "deck" || source.kind === "lent" : true
  );
  switch (row.status) {
    case "basic":
      return row.inDeck > 0 ? `${row.inDeck} in deck` : "basic land";
    case "in-deck":
      return row.proxies === 0
        ? "in deck"
        : row.proxies === row.inDeck
          ? `${row.proxies === 1 ? "proxy" : "proxies"} in deck`
          : `in deck, ${row.proxies} ${row.proxies === 1 ? "proxy" : "proxies"}`;
    case "missing":
      return row.notOwned === row.quantity ? "not owned" : `${row.notOwned} not owned`;
    default:
      if (!first) {
        return "";
      }
      return first.kind === "unassigned"
        ? "unassigned"
        : first.kind === "lent"
          ? first.name.replace(/^Lent/, "lent")
          : `in ${first.name}`;
  }
}

/** The status in full, for a tooltip. */
export function statusTitle(row: DeckRow) {
  if (row.isBasic) {
    return "Basic lands are always available.";
  }
  const proxies =
    row.proxies === 0
      ? ""
      : row.proxies === row.inDeck
        ? row.proxies === 1
          ? ", a proxy"
          : ", all proxies"
        : `, ${row.proxies} of them ${row.proxies === 1 ? "a proxy" : "proxies"}`;
  const inDeck = `${row.inDeck} of ${row.quantity} in the deck${proxies}`;
  const sources = describeSources(row);
  return sources ? `${inDeck} · ${sources}` : inDeck;
}

/** "2 in Binder · 1 in deck Hobbit": where a row's lacking copies are. */
export function describeSources(row: Pick<DeckRow, "sources" | "notOwned">) {
  const parts = row.sources.map((source) => {
    switch (source.kind) {
      case "deck":
        return `${source.count} in deck ${source.name}`;
      case "lent":
        return `${source.count} ${source.name.replace(/^Lent/, "lent")}`;
      case "unassigned":
        return `${source.count} unassigned`;
      default:
        return `${source.count} in ${source.name}`;
    }
  });
  if (row.notOwned > 0) {
    parts.push(`${row.notOwned} not owned`);
  }
  return parts.join(" · ");
}
