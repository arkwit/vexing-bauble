// Compares a parsed ManaBox export with the collection, so that importing the
// same export again adds nothing and a newer export adds only what is new.
import type { Card, OwnedCopy } from "@/types/card";
import type {
  ManaBoxCopyImport,
  ManaBoxParseResult,
  ManaBoxPrintingImport,
} from "./manabox-csv";

/** Proxies are made in the app; ManaBox exports never contain them. */
const APP_ONLY_FINISH = "paper/proxy";

/** Copies count as the same when printing, finish, language and condition match. */
export function copyKey(
  scryfallId: string,
  finish: string,
  language: string,
  condition: string
) {
  return [scryfallId, finish, language, condition]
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
}

type AppCopy = { copy: OwnedCopy; card: Card; setCode: string; collectorNumber: string };

function groupAppCopies(collection: Card[]) {
  const groups = new Map<string, AppCopy[]>();
  for (const card of collection) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        if (copy.finish.trim().toLocaleLowerCase() === APP_ONLY_FINISH) {
          continue;
        }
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

/**
 * Plans an import of `parsed` into `collection`. Per group of identical
 * copies, the export's count is compared with the collection's: only the
 * difference is created, so existing copies keep their purchase data and
 * binders. Within a group, export rows fill the existing copies first, in
 * file order; the remaining rows become new copies.
 */
export function planManaBoxImport(
  parsed: ManaBoxParseResult,
  collection: Card[]
): ManaBoxImportPlan {
  const appGroups = groupAppCopies(collection);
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
  let existingCopies = 0;

  for (const [key, group] of exportGroups) {
    const inApp = appGroups.get(key)?.length ?? 0;
    existingCopies += Math.min(group.total, inApp);
    if (group.total <= inApp) {
      continue;
    }

    // Skip as many exported copies as the app already has, in file order.
    let toSkip = inApp;
    const created: ManaBoxCopyImport[] = [];
    for (const copy of group.copies) {
      const skipped = Math.min(toSkip, copy.quantity);
      toSkip -= skipped;
      if (copy.quantity > skipped) {
        created.push({ ...copy, quantity: copy.quantity - skipped });
      }
    }
    toCreate.set(group.scryfallId, [
      ...(toCreate.get(group.scryfallId) ?? []),
      ...created,
    ]);

    const [first] = group.copies;
    const info = rowInfo.get(group.scryfallId);
    newGroups.push({
      key,
      name: info?.name ?? "Card",
      setCode: info?.setCode ?? "",
      collectorNumber: info?.collectorNumber ?? "",
      finish: first.finish,
      language: first.language,
      condition: first.condition,
      inExport: group.total,
      inApp,
      toCreate: group.total - inApp,
    });
  }

  const extraGroups: ExtraCopyGroup[] = [];
  for (const [key, copies] of appGroups) {
    const inExport = exportGroups.get(key)?.total ?? 0;
    if (copies.length <= inExport) {
      continue;
    }
    // Suggest unassigned copies first, then the most recently added.
    const candidates = [...copies].sort(
      (left, right) =>
        Number(left.copy.binder_id !== null) -
          Number(right.copy.binder_id !== null) ||
        right.copy.id - left.copy.id
    );
    const [{ copy, card, setCode, collectorNumber }] = copies;
    extraGroups.push({
      key,
      name: card.name,
      setCode,
      collectorNumber,
      finish: copy.finish,
      language: copy.language,
      condition: copy.condition,
      inExport,
      inApp: copies.length,
      copyIds: candidates
        .slice(0, copies.length - inExport)
        .map((candidate) => candidate.copy.id),
    });
  }

  const byName = (left: CopyGroup, right: CopyGroup) =>
    left.name.localeCompare(right.name) ||
    left.setCode.localeCompare(right.setCode);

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
  };
}
