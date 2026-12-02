// Taking a deck apart (AP 4.2): which copies go back, grouped by the storage
// location they call home, and what goes back into the land box.
import { compareText } from "./locale";
import type { Card, OwnedCopy, Printing } from "@/types/card";
import type { DeckView, Location } from "./actions";
import { gathers, PROXY_FINISH } from "./deck-build";
import { isBasicLand } from "./deck-view";

/** all: every copy in the deck. tidy: only those its list no longer needs
 * (after the list changed). */
export type TakeApartMode = "all" | "tidy";

/** Copies of one version going back to one place. */
export interface ReturnItem {
  key: string;
  card: Card;
  printing: Printing;
  finish: string;
  language: string;
  proxy: boolean;
  copyIds: number[];
}

export interface ReturnGroup {
  key: string;
  /** null: no home (or it is gone); you choose where they go. */
  homeId: number | null;
  name: string;
  items: ReturnItem[];
}

export interface ReturnPlan {
  groups: ReturnGroup[];
  /** Unscanned basic lands of the list: back into the land box, nothing to
   * book. Only when taking all apart. */
  landBox: { name: string; quantity: number }[];
  copies: number;
}

export function planTakeApart(
  deck: DeckView,
  collection: Card[],
  locations: Location[],
  mode: TakeApartMode
): ReturnPlan {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const inDeck = new Set(deck.copy_ids);
  const gathered = deck.entries.filter((entry) => gathers(entry, categories));

  // Copies in the deck, per card.
  const copiesByCard = new Map<number, { card: Card; printing: Printing; copy: OwnedCopy }[]>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (inDeck.has(copy.id)) {
          copiesByCard.set(card.id, [...(copiesByCard.get(card.id) ?? []), { card, printing, copy }]);
        }
      }
    }
  }

  const going: { card: Card; printing: Printing; copy: OwnedCopy }[] = [];
  for (const [cardId, copies] of copiesByCard) {
    if (mode === "all") {
      going.push(...copies);
      continue;
    }
    const entries = gathered.filter((entry) => entry.card_id === cardId);
    const needed = entries.reduce((total, entry) => total + entry.quantity, 0);
    const preferred = new Set(entries.map((entry) => entry.printing_id));
    // What goes first: proxies, then printings the list does not prefer,
    // then the newest; the real, preferred copies stay.
    const order = [...copies].sort(
      (a, b) =>
        Number(b.copy.finish === PROXY_FINISH) - Number(a.copy.finish === PROXY_FINISH) ||
        Number(!preferred.has(b.printing.id)) - Number(!preferred.has(a.printing.id)) ||
        b.copy.id - a.copy.id
    );
    going.push(...order.slice(0, Math.max(0, copies.length - needed)));
  }

  const groups = new Map<string, ReturnGroup>();
  for (const { card, printing, copy } of going) {
    const home = copy.home_location_id == null ? undefined : byId.get(copy.home_location_id);
    const homeId = home?.kind === "storage" ? home.id : null;
    const groupKey = homeId === null ? "none" : `home:${homeId}`;
    const group = groups.get(groupKey) ?? {
      key: groupKey,
      homeId,
      name: homeId === null ? "No home" : home!.name,
      items: [],
    };
    const itemKey = [printing.id, copy.finish, copy.language, groupKey].join("|");
    let item = group.items.find((candidate) => candidate.key === itemKey);
    if (!item) {
      item = {
        key: itemKey,
        card,
        printing,
        finish: copy.finish,
        language: copy.language,
        proxy: copy.finish === PROXY_FINISH,
        copyIds: [],
      };
      group.items.push(item);
    }
    item.copyIds.push(copy.id);
    groups.set(groupKey, group);
  }

  const landBox: ReturnPlan["landBox"] = [];
  if (mode === "all") {
    const listed = new Map<number, { name: string; quantity: number }>();
    for (const entry of gathered.filter((item) => isBasicLand(item.type_line))) {
      const land = listed.get(entry.card_id) ?? { name: entry.card_name, quantity: 0 };
      land.quantity += entry.quantity;
      listed.set(entry.card_id, land);
    }
    for (const [cardId, land] of listed) {
      const unscanned = land.quantity - (copiesByCard.get(cardId)?.length ?? 0);
      if (unscanned > 0) {
        landBox.push({ name: land.name, quantity: unscanned });
      }
    }
  }

  return {
    groups: [...groups.values()]
      .map((group) => ({
        ...group,
        items: group.items.sort((a, b) => compareText(a.card.name, b.card.name)),
      }))
      // Homes by name, those without one last.
      .sort((a, b) => Number(a.homeId === null) - Number(b.homeId === null) || compareText(a.name, b.name)),
    landBox: landBox.sort((a, b) => compareText(a.name, b.name)),
    copies: going.length,
  };
}

/** What POST /decks/{id}/take-apart gets for the ticked items: each copy to
 * its home, those without one where `targets` says (unassigned if unset). */
export function returnMoves(
  plan: ReturnPlan,
  ticked: ReadonlySet<string>,
  targets: Record<string, number | null>
) {
  return plan.groups.flatMap((group) =>
    group.items
      .filter((item) => ticked.has(item.key))
      .flatMap((item) =>
        item.copyIds.map((copyId) => ({
          copy_id: copyId,
          location_id: group.homeId ?? targets[item.key] ?? null,
        }))
      )
  );
}
