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
