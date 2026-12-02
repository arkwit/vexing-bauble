// Compares a parsed ManaBox export with the collection, so that importing the
// same export again adds nothing and a newer export adds only what is new.
import { compareText } from "./locale";
import type { Card, OwnedCopy } from "@/types/card";
import type { CollectionFingerprint } from "./actions";
import {
  normalizeCondition,
  normalizeFinish,
  normalizeLanguage,
  type ManaBoxCopyImport,
  type ManaBoxParseResult,
  type ManaBoxPrintingImport,
} from "./manabox-csv";

/** Proxies are made in the app; they are never suggested for deletion. */
const PROXY_FINISH = "paper/proxy";

function text(value: unknown) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

/**
 * Copies count as the same when printing, finish, language and condition
 * match. Both sides go through the CSV import's normalization, so "de" and
 * "German" or "NM" and "Near Mint" are the same.
 */
export function copyKey(
  scryfallId: string,
  finish: string,
  language: string,
  condition: string
) {
  return [
    text(scryfallId),
    normalizeFinish(text(finish)),
    normalizeLanguage(text(language)),
    normalizeCondition(text(condition)),
  ]
    .map((part) => part.trim().toLocaleLowerCase())
    .join("|");
}

export interface CopyGroup {
  key: string;
  name: string;
  setCode: string;
  collectorNumber: string;
  finish: string;
  language: string;
  condition: string;
  inExport: number;
  inApp: number;
}

export interface NewCopyGroup extends CopyGroup {
  /** Copies of this group the import creates. */
  toCreate: number;
}

export interface ExtraCopyGroup extends CopyGroup {
  /** App copies beyond the export's count; deleted only if the user asks. */
  copyIds: number[];
}

export interface ManaBoxImportPlan {
  /** Request for importManaBoxCollection(): only the copies to create. */
  printings: ManaBoxPrintingImport[];
  newGroups: NewCopyGroup[];
  newCopies: number;
  /** Copies of the export the collection already has; left untouched. */
  existingCopies: number;
  /** In the collection but not (or less often) in the export. */
  extraGroups: ExtraCopyGroup[];
  extraCopies: number;
  /**
   * The collection this plan was made against. Sent with the import so the
   * backend refuses it once the plan is outdated, instead of duplicating.
   */
  expectedCollection: CollectionFingerprint;
}

type AppCopy = { copy: OwnedCopy; card: Card; setCode: string; collectorNumber: string };

function groupAppCopies(collection: Card[]) {
  const groups = new Map<string, AppCopy[]>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const key = copyKey(
          printing.scryfall_id,
          copy.finish,
          copy.language,
          copy.condition
        );
        const group = groups.get(key) ?? [];
        group.push({
          copy,
          card,
          setCode: printing.set_code,
          collectorNumber: printing.collector_number,
        });
        groups.set(key, group);
      }
    }
  }
  return groups;
}

export function collectionFingerprint(collection: Card[]): CollectionFingerprint {
  let copies = 0;
  let maxCopyId: number | null = null;
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        copies += 1;
        maxCopyId = Math.max(maxCopyId ?? copy.id, copy.id);
      }
    }
  }
  return { copies, max_copy_id: maxCopyId };
}

function cents(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

/**
 * Whether an export row describes this app copy. The backend fills a missing
 * purchase price with the day's price, so a row without one matches any.
 */
function samePurchase(row: ManaBoxCopyImport, copy: OwnedCopy) {
  return (
    (row.purchase_date ?? null) === (copy.purchase_date ?? null) &&
    (row.purchase_price === null ||
      cents(row.purchase_price) === cents(copy.purchase_price))
  );
}

/** Copies to keep come first: those in a location, then the oldest. */
function keepFirst(left: AppCopy, right: AppCopy) {
  return (
    Number(right.copy.location_id != null) - Number(left.copy.location_id != null) ||
    left.copy.id - right.copy.id
  );
}

/** The collection with only the copies in one location (AP 7.3). */
export function copiesInLocation(collection: Card[], locationId: number): Card[] {
  return collection.flatMap((card) => {
    const printings = card.printings.flatMap((printing) => {
      const copies = printing.copies.filter((copy) => copy.location_id === locationId);
      return copies.length > 0 ? [{ ...printing, copies }] : [];
    });
    return printings.length > 0 ? [{ ...card, printings }] : [];
  });
}

/**
 * Plans an import of `parsed` into `collection`. Per group of identical
 * copies, the export's count is compared with the collection's: only the
 * difference is created, so existing copies keep their purchase data and
 * locations. Export rows are first paired with the app copies that have the
 * same purchase date and price, the rest in file order; rows left over become
 * new copies, app copies left over are suggested for deletion.
 *
 * With `locationId`, the export is what one location holds (a ManaBox
 * binder scanned for it): it is compared with the copies in that location
 * only, and new copies go there. Copies elsewhere are left alone.
 */
export function planManaBoxImport(
  parsed: ManaBoxParseResult,
  collection: Card[],
  { locationId = null }: { locationId?: number | null } = {}
): ManaBoxImportPlan {
  const appGroups = groupAppCopies(
    locationId === null ? collection : copiesInLocation(collection, locationId)
  );
  const rowInfo = new Map(
    parsed.previewRows.map((row) => [row.scryfallId, row] as const)
  );

  const exportGroups = new Map<
    string,
    { scryfallId: string; copies: ManaBoxCopyImport[]; total: number }
  >();
  for (const printing of parsed.printings) {
    for (const copy of printing.copies) {
      const key = copyKey(
        printing.scryfall_id,
        copy.finish,
        copy.language,
        copy.condition
      );
      const group = exportGroups.get(key) ?? {
        scryfallId: printing.scryfall_id,
        copies: [],
        total: 0,
      };
      group.copies.push(copy);
      group.total += copy.quantity;
      exportGroups.set(key, group);
    }
  }

  const toCreate = new Map<string, ManaBoxCopyImport[]>();
  const newGroups: NewCopyGroup[] = [];
  const extraGroups: ExtraCopyGroup[] = [];
  let existingCopies = 0;

  for (const key of new Set([...exportGroups.keys(), ...appGroups.keys()])) {
    const exportGroup = exportGroups.get(key);
    const appCopies = [...(appGroups.get(key) ?? [])].sort(keepFirst);
    const inExport = exportGroup?.total ?? 0;
    const inApp = appCopies.length;
    existingCopies += Math.min(inExport, inApp);

    const rows = (exportGroup?.copies ?? []).map((copy) => ({
      copy,
      remaining: copy.quantity,
    }));
    const unmatched: AppCopy[] = [];
    for (const appCopy of appCopies) {
      const row = rows.find(
        (candidate) =>
          candidate.remaining > 0 && samePurchase(candidate.copy, appCopy.copy)
      );
      if (row) {
        row.remaining -= 1;
      } else {
        unmatched.push(appCopy);
      }
    }
    // App copies without a matching row take the remaining rows in file order.
    let toSkip = unmatched.length;
    for (const row of rows) {
      const skipped = Math.min(toSkip, row.remaining);
      row.remaining -= skipped;
      toSkip -= skipped;
    }

    if (exportGroup && inExport > inApp) {
      const created = rows
        .filter((row) => row.remaining > 0)
        .map((row) => ({
          ...row.copy,
          quantity: row.remaining,
          ...(locationId === null ? {} : { location_id: locationId }),
        }));
      toCreate.set(exportGroup.scryfallId, [
        ...(toCreate.get(exportGroup.scryfallId) ?? []),
        ...created,
      ]);

      const [first] = exportGroup.copies;
      const info = rowInfo.get(exportGroup.scryfallId);
      newGroups.push({
        key,
        name: info?.name ?? "Card",
        setCode: info?.setCode ?? "",
        collectorNumber: info?.collectorNumber ?? "",
        finish: first.finish,
        language: first.language,
        condition: first.condition,
        inExport,
        inApp,
        toCreate: inExport - inApp,
      });
      continue;
    }

    const [{ copy, card, setCode, collectorNumber }] = appCopies;
    const isProxy = normalizeFinish(text(copy.finish)).toLowerCase() === PROXY_FINISH;
    if (inApp > inExport && !isProxy) {
      extraGroups.push({
        key,
        name: card.name,
        setCode,
        collectorNumber,
        finish: copy.finish,
        language: copy.language,
        condition: copy.condition,
        inExport,
        inApp,
        // Unmatched copies, unassigned and newest first. At least
        // inApp - inExport copies are unmatched, as each match uses up a row.
        copyIds: unmatched
          .reverse()
          .slice(0, inApp - inExport)
          .map((candidate) => candidate.copy.id),
      });
    }
  }

  const byName = (left: CopyGroup, right: CopyGroup) =>
    compareText(left.name, right.name) ||
    compareText(left.setCode, right.setCode);

  return {
    printings: [...toCreate].map(([scryfallId, copies]) => ({
      scryfall_id: scryfallId,
      copies,
    })),
    newGroups: newGroups.sort(byName),
    newCopies: newGroups.reduce((total, group) => total + group.toCreate, 0),
    existingCopies,
    extraGroups: extraGroups.sort(byName),
    extraCopies: extraGroups.reduce(
      (total, group) => total + group.copyIds.length,
      0
    ),
    expectedCollection: collectionFingerprint(collection),
  };
}
