// Deck statistics (AP 3.3): mana curve, colors, types, price and how much
// of the deck you own. Only cards that count towards the deck are counted;
// prices only for categories that count towards the price.
import { APP_LOCALE } from "./locale";
import type { DeckCategoryView } from "./actions";
import type { DeckRow, DeckSummary } from "./deck-view";

export const MANA_COLORS = ["W", "U", "B", "R", "G", "C"] as const;
export type ManaColor = (typeof MANA_COLORS)[number];

export const CARD_TYPES = [
  "Creature",
  "Instant",
  "Sorcery",
  "Artifact",
  "Enchantment",
  "Planeswalker",
  "Battle",
  "Land",
] as const;

export interface DeckStats {
  /** Nonland cards by mana value: "0" to "6", then "7+". */
  curve: { label: string; count: number }[];
  /** Average mana value of the nonland cards; null without any. */
  averageManaValue: number | null;
  /** Mana symbols in the costs of nonland cards (hybrid counts for both). */
  pips: Record<ManaColor, number>;
  /** Lands by the colors they make; a dual land counts for both. */
  landColors: Record<ManaColor, number>;
  lands: number;
  /** Cards per type, most first; an artifact creature counts for both. */
  types: { type: string; count: number }[];
  price: {
    /** One of each copy in the list, in euros. */
    total: number;
    /** The deck's copies you do not own, basic lands aside: the same cards
     * as ownership.notOwned. */
    notOwned: number;
    /** Copies you do not own beside the deck that count in price, e.g. a
     * constructed sideboard; and how many. */
    notOwnedBeside: number;
    notOwnedBesideCards: number;
    /** What the deck's proxies would cost as real cards. */
    proxies: number;
    /** Cards without a known price, left out of all. */
    unpriced: number;
  };
  ownership: {
    listed: number;
    /** Owned anywhere (also in other decks or lent); basic lands always.
     * Proxies in the deck are not. */
    owned: number;
    /** Proxies in the deck standing in for cards you own no free real
     * copy of (AP 5.2). */
    proxies: number;
    notOwned: number;
    /** owned / listed, 0 to 1. */
    share: number;
  };
}

const emptyColors = (): Record<ManaColor, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

/** The front face's types: "Creature — Elf" of "Creature — Elf // Land". */
function frontTypes(typeLine: string | null) {
  return (typeLine ?? "").split(" // ")[0].split(" — ")[0].split(/\s+/);
}

/** Colored and colorless symbols of a mana cost such as "{2}{W/U}{G/P}". */
export function manaSymbols(cost: string | null): ManaColor[] {
  const symbols: ManaColor[] = [];
  for (const [, symbol] of (cost ?? "").matchAll(/\{([^}]+)\}/g)) {
    if (symbol === "C") {
      symbols.push("C");
      continue;
    }
    for (const color of "WUBRG") {
      if (symbol.split("/").includes(color)) {
        symbols.push(color as ManaColor);
      }
    }
  }
  return symbols;
}

/** Proxies in the deck for cards you own no free real copy of; basic lands
 * are always owned. */
const unownedProxies = (row: DeckRow) => (row.isBasic ? 0 : row.proxies - row.ownedProxies);

export function deckStats(summary: DeckSummary, categories: DeckCategoryView[]): DeckStats {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const mainOf = (row: DeckRow) => {
    const primary = row.categories.find((item) => item.is_primary);
    return primary ? byId.get(primary.category_id) : undefined;
  };
  const rows = summary.groups.flatMap((group) => group.rows);

  const curve = new Map<string, number>(
    ["0", "1", "2", "3", "4", "5", "6", "7+"].map((label) => [label, 0])
  );
  const pips = emptyColors();
  const landColors = emptyColors();
  const types = new Map<string, number>();
  let lands = 0;
  let manaValues = 0;
  let nonland = 0;
  const price = {
    total: 0,
    notOwned: 0,
    notOwnedBeside: 0,
    notOwnedBesideCards: 0,
    proxies: 0,
    unpriced: 0,
  };
  const ownership = { listed: 0, owned: 0, proxies: 0, notOwned: 0, share: 1 };

  for (const row of rows) {
    const category = mainOf(row);
    const inDeck = category?.counts_in_deck ?? true;
    if (category?.counts_in_price ?? true) {
      if (row.price_eur === null) {
        price.unpriced += row.quantity;
      } else {
        price.total += row.price_eur * row.quantity;
        // notOwned is 0 for basic lands.
        if (inDeck) {
          price.notOwned += row.price_eur * row.notOwned;
          // notOwned and unowned proxies are 0 for basic lands.
          price.proxies += row.price_eur * unownedProxies(row);
        } else {
          price.notOwnedBeside += row.price_eur * row.notOwned;
          price.notOwnedBesideCards += row.notOwned;
        }
      }
    }
    if (!inDeck) {
      continue;
    }

    ownership.listed += row.quantity;
    ownership.notOwned += row.notOwned;
    ownership.proxies += unownedProxies(row);
    const cardTypes = frontTypes(row.type_line);
    for (const type of CARD_TYPES) {
      if (cardTypes.includes(type)) {
        types.set(type, (types.get(type) ?? 0) + row.quantity);
      }
    }
    if (cardTypes.includes("Land")) {
      lands += row.quantity;
      for (const color of row.produced_mana) {
        if (color in landColors) {
          landColors[color as ManaColor] += row.quantity;
        }
      }
      continue;
    }
    const manaValue = row.cmc ?? 0;
    nonland += row.quantity;
    manaValues += manaValue * row.quantity;
    const label = manaValue >= 7 ? "7+" : String(Math.floor(manaValue));
    curve.set(label, (curve.get(label) ?? 0) + row.quantity);
    for (const symbol of manaSymbols(row.mana_cost)) {
      pips[symbol] += row.quantity;
    }
  }
  ownership.owned = ownership.listed - ownership.notOwned - ownership.proxies;
  ownership.share = ownership.listed ? ownership.owned / ownership.listed : 1;

  return {
    curve: [...curve].map(([label, count]) => ({ label, count })),
    averageManaValue: nonland ? manaValues / nonland : null,
    pips,
    landColors,
    lands,
    types: [...types]
      .map(([type, count]) => ({ type, count }))
      .sort((left, right) => right.count - left.count),
    price,
    ownership,
  };
}

/** "1.234,50 €" in the reader's format, as the rest of the app shows euros. */
export function formatEuro(value: number) {
  return `${new Intl.NumberFormat(APP_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)} €`;
}
