import type { Card, OwnedCopy } from "@/types/card";

export type CopyChanges = {
  /** New copies, as the backend returned them. */
  added?: OwnedCopy[];
  /** Changed copies, as the backend returned them. */
  updated?: OwnedCopy[];
  /** IDs of copies that are gone. */
  deleted?: number[];
};

/**
 * The collection after copies changed, without loading it again
 * (PERFORMANCE.md, P4): the shape GET /collection would answer with. Copies
 * stay ordered by ID within their printing, and a printing or card left
 * without copies leaves the collection. Unchanged cards and printings are the
 * same objects as before.
 *
 * Returns null when a copy belongs to a printing the collection does not
 * have yet: its card data is missing, so load the collection instead.
 */
export function applyCopyChanges(collection: Card[], changes: CopyChanges): Card[] | null {
  const gone = new Set(changes.deleted ?? []);
  const changed = [...(changes.updated ?? []), ...(changes.added ?? [])];
  for (const copy of changed) {
    gone.add(copy.id);
  }
  const arriving = new Map<number, OwnedCopy[]>();
  for (const copy of changed) {
    arriving.set(copy.printing_id, [...(arriving.get(copy.printing_id) ?? []), copy]);
  }

  const known = new Set(collection.flatMap((card) => card.printings.map((printing) => printing.id)));
  if ([...arriving.keys()].some((printingId) => !known.has(printingId))) {
    return null;
  }

  const result: Card[] = [];
  for (const card of collection) {
    let cardChanged = false;
    const printings = [];
    for (const printing of card.printings) {
      const incoming = arriving.get(printing.id) ?? [];
      const touched =
        incoming.length > 0 || printing.copies.some((copy) => gone.has(copy.id));
      if (!touched) {
        printings.push(printing);
        continue;
      }
      cardChanged = true;
      const copies = [
        ...printing.copies.filter((copy) => !gone.has(copy.id)),
        ...incoming,
      ].sort((left, right) => left.id - right.id);
      if (copies.length > 0) {
        printings.push({ ...printing, copies });
      }
    }
    if (!cardChanged) {
      result.push(card);
    } else if (printings.length > 0) {
      result.push({ ...card, printings });
    }
  }
  return result;
}

/**
 * The older of two data versions ("<run>-<count>", version_tag() in
 * backend/collection_data.py), the one both answers it came with show at
 * least. "" when they come from different runs of the backend and cannot be
 * compared: no version is "", so a page holding it reloads when shown again.
 */
export function olderVersion(left: string, right: string): string {
  if (left === right) {
    return left;
  }
  const [leftRun, leftCount] = left.split("-");
  const [rightRun, rightCount] = right.split("-");
  if (!leftRun || leftRun !== rightRun) {
    return "";
  }
  return Number(leftCount) <= Number(rightCount) ? left : right;
}

/**
 * Loads with load() until nothing changed what the page shows while it
 * loaded (changes() counts that): an answer requested before such a change
 * may lack it, and showing it would undo the change on screen. null when
 * every try was overtaken; the page then keeps what it shows.
 */
export async function loadUnlessOvertaken<T>(
  load: () => Promise<T>,
  changes: () => number,
  tries = 3
): Promise<T | null> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const before = changes();
    const loaded = await load();
    if (changes() === before) {
      return loaded;
    }
  }
  return null;
}
