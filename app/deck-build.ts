// Building a deck (AP 4.1): for every copy the deck lacks, where to take one
// from, and the pick list to gather them by. Preselected, in this order: the
// preferred printing from storage, another printing from storage (then
// unassigned copies), the same for proxies, a copy from another deck (one
// that can spare it first), else nothing: not owned, or lent out.
import { compareText } from "./locale";
import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { DeckCategoryView, DeckNeed, DeckView, Location } from "./actions";
import { PROXY_FINISH, summarizeDeck, type DeckRow } from "./deck-view";

export { PROXY_FINISH };

/** Copies of one version of a card in one place, free to take. */
export interface BuildSource {
  key: string;
  kind: "storage" | "unassigned" | "deck";
  locationId: number | null;
  /** "Binder", "Unassigned" or the deck's name. */
  locationName: string;
  card: Card;
  printing: Printing;
  finish: string;
  language: string;
  proxy: boolean;
  copyIds: number[];
}

/** One copy the deck lacks, and where it could come from. */
export interface BuildSlot {
  id: string;
  row: DeckRow;
  /** Best first. */
  sources: BuildSource[];
  defaultKey: string | null;
}

/** A real copy that could take the place of a proxy in the deck. */
export interface ProxySwap {
  key: string;
  cardName: string;
  proxyId: number;
  source: BuildSource;
  copyId: number;
}

export interface BuildPlan {
  slots: BuildSlot[];
  /** Basic lands no free scanned copy of the preferred printing covers:
   * fetched from the land box, nothing to book. */
  landBox: { name: string; quantity: number }[];
  /** Copies only lent out: ask for them back. */
  lent: { name: string; quantity: number; borrowers: string[] }[];
  /** Copies you do not own: proxy or buy. */
  notOwned: { name: string; quantity: number }[];
  proxySwaps: ProxySwap[];
  /** Per deck and card, how many copies the deck can spare (copies in it
   * beyond what its list asks for; never below 0). */
  spare: Map<number, Map<number, number>>;
}

/** Whether building gathers an entry's copies: its main category counts
 * towards the deck or its price (a Maybeboard does not). Taking a deck
 * apart tidies up by the same rule. */
export function gathers(
  row: Pick<DeckRow, "categories">,
  categories: Map<number, DeckCategoryView>
) {
  const primary = row.categories.find((item) => item.is_primary);
  const category = primary ? categories.get(primary.category_id) : undefined;
  return category ? category.counts_in_deck || category.counts_in_price : true;
}

export function planBuild(
  deck: DeckView,
  collection: Card[],
  locations: Location[],
  needs: DeckNeed[]
): BuildPlan {
  const summary = summarizeDeck(deck, collection, locations);
  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const byId = new Map(locations.map((location) => [location.id, location]));
  const inTarget = new Set(deck.copy_ids);
  const cards = new Map(collection.map((card) => [card.id, card]));

  // What other decks can spare, per card, before any choice.
  const spareBefore = new Map<number, Map<number, number>>();
  const copiesIn = new Map<string, number>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (copy.location_id !== null && byId.get(copy.location_id)?.kind === "deck") {
          const key = `${copy.location_id}:${card.id}`;
          copiesIn.set(key, (copiesIn.get(key) ?? 0) + 1);
        }
      }
    }
  }
  const need = new Map(needs.map((item) => [`${item.deck_id}:${item.card_id}`, item.quantity]));
  for (const [key, count] of copiesIn) {
    const [deckId, cardId] = key.split(":").map(Number);
    const perDeck = spareBefore.get(deckId) ?? new Map<number, number>();
    perDeck.set(cardId, Math.max(0, count - (need.get(key) ?? 0)));
    spareBefore.set(deckId, perDeck);
  }
  // Used up as the preselection takes copies.
  const spare = new Map([...spareBefore].map(([deckId, perDeck]) => [deckId, new Map(perDeck)]));

  // Free versions of each card outside this deck.
  const sourcesByCard = new Map<number, BuildSource[]>();
  const lentByCard = new Map<number, { count: number; borrowers: Set<string> }>();
  const proxiesInDeck = new Map<number, OwnedCopy[]>();
  for (const card of collection) {
    const versions = new Map<string, BuildSource>();
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (inTarget.has(copy.id)) {
          if (copy.finish === PROXY_FINISH) {
            proxiesInDeck.set(card.id, [...(proxiesInDeck.get(card.id) ?? []), copy]);
          }
          continue;
        }
        const location = copy.location_id === null ? undefined : byId.get(copy.location_id);
        if (location?.kind === "lent") {
          const lent = lentByCard.get(card.id) ?? { count: 0, borrowers: new Set<string>() };
          lent.count += 1;
          lent.borrowers.add(location.borrower ?? location.name);
          lentByCard.set(card.id, lent);
          continue;
        }
        const kind: BuildSource["kind"] =
          copy.location_id === null ? "unassigned" : location?.kind === "deck" ? "deck" : "storage";
        const key = [printing.id, copy.finish, copy.language, copy.location_id ?? "none"].join("|");
        const source = versions.get(key) ?? {
          key,
          kind,
          locationId: copy.location_id,
          locationName:
            kind === "unassigned" ? "Unassigned" : (location?.name ?? "Another location"),
          card,
          printing,
          finish: copy.finish,
          language: copy.language,
          proxy: copy.finish === PROXY_FINISH,
          copyIds: [],
        };
        source.copyIds.push(copy.id);
        versions.set(key, source);
      }
    }
    sourcesByCard.set(card.id, [...versions.values()]);
  }

  const left = new Map<string, number>();
  const sourceLeft = (source: BuildSource) => left.get(source.key) ?? source.copyIds.length;
  const spareLeft = (source: BuildSource) =>
    spare.get(source.locationId ?? -1)?.get(source.card.id) ?? 0;
  /** Lower is better; see the order at the top. */
  function rank(source: BuildSource, preferred: number | null) {
    const other = source.printing.id === preferred ? 0 : 1;
    const tier =
      source.kind === "deck"
        ? spareLeft(source) > 0
          ? 8
          : 9
        : (source.proxy ? 4 : 0) + other * 2 + (source.kind === "unassigned" ? 1 : 0);
    return [tier, source.proxy ? 1 : 0, source.locationName, other];
  }
  function compare(left: (string | number)[], right: (string | number)[]) {
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) {
        return left[index] < right[index] ? -1 : 1;
      }
    }
    return 0;
  }
  function take(source: BuildSource) {
    left.set(source.key, sourceLeft(source) - 1);
    if (source.kind === "deck") {
      spare.get(source.locationId!)?.set(source.card.id, Math.max(0, spareLeft(source) - 1));
    }
  }

  const rows = summary.groups
    .flatMap((group) => group.rows)
    .filter((row) => gathers(row, categories));
  // The deck's own cards before Sideboard and the like, as in summarizeDeck.
  const counting = (row: DeckRow) => {
    const primary = row.categories.find((item) => item.is_primary);
    return primary ? (categories.get(primary.category_id)?.counts_in_deck ?? true) : true;
  };
  rows.sort((a, b) => Number(counting(b)) - Number(counting(a)));

  const plan: BuildPlan = {
    slots: [],
    landBox: [],
    lent: [],
    notOwned: [],
    proxySwaps: [],
    spare: spareBefore,
  };
  const lentLeft = new Map([...lentByCard].map(([cardId, lent]) => [cardId, lent.count]));
  // One line per card, however often the list has it.
  const landBox = new Map<number, BuildPlan["landBox"][number]>();
  const lent = new Map<number, BuildPlan["lent"][number]>();
  const notOwned = new Map<number, BuildPlan["notOwned"][number]>();
  const add = <T extends { name: string; quantity: number }>(
    lines: Map<number, T>,
    row: DeckRow,
    quantity: number,
    extra: Omit<T, "name" | "quantity">
  ) => {
    const line = lines.get(row.card_id) ?? ({ name: row.card_name, quantity: 0, ...extra } as T);
    line.quantity += quantity;
    lines.set(row.card_id, line);
  };
  for (const row of rows) {
    let missing = row.quantity - row.inDeck;
    if (missing <= 0) {
      continue;
    }
    const all = sourcesByCard.get(row.card_id) ?? [];
    // Basic lands: only a free scanned copy of the preferred printing.
    const sources = row.isBasic
      ? all.filter((source) => source.kind === "storage" && source.printing.id === row.printing_id)
      : all;
    let slot = 0;
    while (missing > 0) {
      const usable = sources.filter((source) => sourceLeft(source) > 0);
      if (usable.length === 0) {
        break;
      }
      const best = usable.reduce((winner, source) =>
        compare(rank(source, row.printing_id), rank(winner, row.printing_id)) < 0 ? source : winner
      );
      take(best);
      plan.slots.push({
        id: `${row.id}:${slot}`,
        row,
        sources: [...sources].sort((a, b) => compare(rank(a, row.printing_id), rank(b, row.printing_id))),
        defaultKey: best.key,
      });
      slot += 1;
      missing -= 1;
    }
    if (missing === 0) {
      continue;
    }
    if (row.isBasic) {
      add(landBox, row, missing, {});
      continue;
    }
    const onLoan = Math.min(missing, lentLeft.get(row.card_id) ?? 0);
    if (onLoan > 0) {
      lentLeft.set(row.card_id, (lentLeft.get(row.card_id) ?? 0) - onLoan);
      add(lent, row, onLoan, {
        borrowers: [...(lentByCard.get(row.card_id)?.borrowers ?? [])].sort(),
      });
    }
    if (missing - onLoan > 0) {
      add(notOwned, row, missing - onLoan, {});
    }
  }
  plan.landBox = [...landBox.values()];
  plan.lent = [...lent.values()];
  plan.notOwned = [...notOwned.values()];

  // Proxies in the deck that a free real copy could replace: offered, never
  // preselected (ROADMAP, decision on proxies).
  for (const [cardId, proxies] of proxiesInDeck) {
    const card = cards.get(cardId);
    const preferred = rows.find((row) => row.card_id === cardId)?.printing_id ?? null;
    const real = (sourcesByCard.get(cardId) ?? [])
      .filter((source) => source.kind !== "deck" && !source.proxy && sourceLeft(source) > 0)
      .sort((a, b) => compare(rank(a, preferred), rank(b, preferred)));
    for (const proxy of proxies) {
      const source = real.find((candidate) => sourceLeft(candidate) > 0);
      if (!source || !card) {
        break;
      }
      const copyId = source.copyIds[source.copyIds.length - sourceLeft(source)];
      take(source);
      plan.proxySwaps.push({ key: `swap:${proxy.id}`, cardName: card.name, proxyId: proxy.id, source, copyId });
    }
  }
  return plan;
}

/** The chosen sources, grouped by where to fetch them: storage locations by
 * name, then unassigned copies, then other decks. */
export interface PickItem {
  key: string;
  source: BuildSource;
  count: number;
}

export interface PickGroup {
  key: string;
  kind: BuildSource["kind"];
  name: string;
  items: PickItem[];
  /** Cards that deck lacks once these are taken, e.g. "Sol Ring (1)". */
  leavesShort: string[];
}

export function pickList(plan: BuildPlan, selections: Record<string, string>): PickGroup[] {
  const items = new Map<string, PickItem>();
  for (const slot of plan.slots) {
    const source = slot.sources.find((candidate) => candidate.key === selections[slot.id]);
    if (source) {
      const item = items.get(source.key) ?? { key: source.key, source, count: 0 };
      item.count += 1;
      items.set(source.key, item);
    }
  }
  const groups = new Map<string, PickGroup>();
  for (const item of items.values()) {
    const { kind, locationId, locationName } = item.source;
    const key = `${kind}:${locationId ?? "none"}`;
    const group = groups.get(key) ?? { key, kind, name: locationName, items: [], leavesShort: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const order = { storage: 0, unassigned: 1, deck: 2 };
  return [...groups.values()]
    .map((group) => {
      group.items.sort((a, b) => compareText(a.source.card.name, b.source.card.name));
      if (group.kind === "deck") {
        // What the deck can spare was counted before any choice.
        const taken = new Map<number, { name: string; count: number }>();
        for (const item of group.items) {
          const card = taken.get(item.source.card.id) ?? { name: item.source.card.name, count: 0 };
          card.count += item.count;
          taken.set(item.source.card.id, card);
        }
        group.leavesShort = [...taken]
          .map(([cardId, card]) => ({
            ...card,
            short: card.count - (plan.spare.get(group.items[0].source.locationId!)?.get(cardId) ?? 0),
          }))
          .filter((card) => card.short > 0)
          .map((card) => `${card.name} (${card.short})`);
      }
      return group;
    })
    .sort((a, b) => order[a.kind] - order[b.kind] || compareText(a.name, b.name));
}

/** The proxy swaps still on offer: those whose real copy no slot has taken
 * since (later swaps give way first). */
export function openSwaps(plan: BuildPlan, selections: Record<string, string>) {
  const used = new Map<string, number>();
  for (const slot of plan.slots) {
    const key = selections[slot.id];
    if (key) {
      used.set(key, (used.get(key) ?? 0) + 1);
    }
  }
  return plan.proxySwaps.filter((swap) => {
    const count = used.get(swap.source.key) ?? 0;
    if (count >= swap.source.copyIds.length) {
      return false;
    }
    used.set(swap.source.key, count + 1);
    return true;
  });
}

/** The copies to move for the ticked pick items and the ticked proxy swaps
 * still on offer. */
export function gatherCopyIds(
  plan: BuildPlan,
  groups: PickGroup[],
  ticked: ReadonlySet<string>,
  selections: Record<string, string>
) {
  const swaps = openSwaps(plan, selections).filter((swap) => ticked.has(swap.key));
  const reserved = new Set(swaps.map((swap) => swap.copyId));
  const copyIds = groups.flatMap((group) =>
    group.items
      .filter((item) => ticked.has(item.key))
      .flatMap((item) => item.source.copyIds.filter((id) => !reserved.has(id)).slice(0, item.count))
  );
  return {
    copyIds: [...copyIds, ...swaps.map((swap) => swap.copyId)],
    swapOut: swaps.map((swap) => swap.proxyId),
  };
}
