import type { Card, Printing } from "@/types/card";

export interface DeckListLine {
  quantity: number;
  name: string;
  setCode: string | null;
  collectorNumber: string | null;
}

/** Owned copies of one printing that are interchangeable for assignment. */
export interface CardVersion {
  key: string;
  card: Card;
  printing: Printing;
  finish: string;
  language: string;
  locationId: number | null;
  copyIds: number[];
}

/** One requested copy from the list; the user picks which version fills it. */
export interface DeckListSlot {
  id: string;
  versions: CardVersion[];
  defaultKey: string | null;
}

export interface DeckListMatch {
  line: DeckListLine;
  cardName: string;
  slots: DeckListSlot[];
  /** Requested copies the collection cannot cover at all. */
  missing: number;
}

const SECTION_HEADERS = new Set([
  "about",
  "deck",
  "main",
  "main deck",
  "maindeck",
  "mainboard",
  "sideboard",
  "side",
  "commander",
  "commanders",
  "companion",
  "maybeboard",
  "maybe",
  "considering",
  "tokens",
  "attractions",
  "stickers",
]);

export function normalizeCardName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’`]/g, "'")
    .replace(/\s*\/{2,3}\s*/g, " // ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

/**
 * Reads plain, MTGO, Arena, Moxfield and Archidekt style lists, e.g.
 * "4 Lightning Bolt", "1x Sol Ring (C21) 263 *F*" or "1 Opt [Draw]".
 * Repeated cards are merged.
 */
export function parseDeckList(text: string): DeckListLine[] {
  const merged = new Map<string, DeckListLine>();
  let inAboutSection = false;

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) {
      continue;
    }

    const header = line.replace(/:$/, "").trim().toLocaleLowerCase();
    if (SECTION_HEADERS.has(header)) {
      // Arena's "About" block holds the deck name, not cards.
      inAboutSection = header === "about";
      continue;
    }
    if (inAboutSection) {
      continue;
    }

    line = line.replace(/^SB:\s*/i, "");
    const quantityMatch = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    const quantity = quantityMatch ? Number(quantityMatch[1]) : 1;
    let rest = quantityMatch ? quantityMatch[2] : line;
    if (quantity < 1) {
      continue;
    }

    // Trailing annotations: foil markers (*F*), categories ([Ramp]), tags (^x^).
    let previous;
    do {
      previous = rest;
      rest = rest.replace(/\s+(\*[^*]+\*|\[[^\]]*\]|\^[^^]*\^)$/, "").trim();
    } while (rest !== previous);

    let setCode: string | null = null;
    let collectorNumber: string | null = null;
    const printingMatch = rest.match(/^(.+?)\s+\(([a-z0-9]{2,8})\)(?:\s+(\S+))?$/i);
    if (printingMatch) {
      rest = printingMatch[1];
      setCode = printingMatch[2].toLocaleLowerCase();
      collectorNumber = printingMatch[3]?.toLocaleLowerCase() ?? null;
    }

    const name = rest.replace(/\s*\/{2,3}\s*/g, " // ").trim();
    if (!name) {
      continue;
    }

    const key = [normalizeCardName(name), setCode, collectorNumber].join("|");
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      merged.set(key, { quantity, name, setCode, collectorNumber });
    }
  }

  return [...merged.values()];
}

function buildNameIndex(collection: Card[]) {
  const byFullName = new Map<string, Card[]>();
  const byFrontFace = new Map<string, Card[]>();
  const add = (index: Map<string, Card[]>, key: string, card: Card) => {
    index.set(key, [...(index.get(key) ?? []), card]);
  };

  for (const card of collection) {
    const fullName = normalizeCardName(card.name);
    add(byFullName, fullName, card);
    // Lists often name only the front face of DFCs, adventures and omens.
    const frontFace = fullName.split(" // ")[0];
    if (frontFace !== fullName) {
      add(byFrontFace, frontFace, card);
    }
  }

  return (name: string) => {
    const key = normalizeCardName(name);
    return byFullName.get(key) ?? byFrontFace.get(key) ?? [];
  };
}

function collectVersions(cards: Card[]) {
  const versions = new Map<string, CardVersion>();
  for (const card of cards) {
    for (const printing of card.printings) {
      for (const copy of printing.copies) {
        const key = [
          printing.id,
          copy.finish,
          copy.language,
          copy.location_id ?? "none",
        ].join("|");
        let version = versions.get(key);
        if (!version) {
          version = {
            key,
            card,
            printing,
            finish: copy.finish,
            language: copy.language,
            locationId: copy.location_id,
            copyIds: [],
          };
          versions.set(key, version);
        }
        version.copyIds.push(copy.id);
      }
    }
  }
  return [...versions.values()];
}

/**
 * Matches list lines to owned copies. Each requested copy becomes a slot whose
 * default is, in order: a copy already in the target location, an unassigned copy
 * of the listed printing, any unassigned copy. Copies in other locations are
 * offered but never chosen by default, so nothing is moved unasked.
 */
export function matchDeckList(
  lines: DeckListLine[],
  collection: Card[],
  targetLocationId: number
): DeckListMatch[] {
  const findCards = buildNameIndex(collection);
  const slotsPerCardSet = new Map<string, number>();
  const claimed = new Map<string, number>();

  return lines.map((line, lineIndex) => {
    const cards = findCards(line.name);
    const cardSetKey = cards
      .map((card) => card.id)
      .sort((a, b) => a - b)
      .join(",");

    const matchesListedPrinting = (version: CardVersion) =>
      line.setCode !== null &&
      version.printing.set_code.toLocaleLowerCase() === line.setCode &&
      (line.collectorNumber === null ||
        version.printing.collector_number.toLocaleLowerCase() ===
          line.collectorNumber);
    const locationRank = (version: CardVersion) =>
      version.locationId === targetLocationId
        ? 0
        : version.locationId === null
          ? 1
          : 2;
    const versions = collectVersions(cards).sort(
      (a, b) =>
        locationRank(a) - locationRank(b) ||
        Number(matchesListedPrinting(b)) - Number(matchesListedPrinting(a))
    );

    const ownedCopies = versions.reduce(
      (total, version) => total + version.copyIds.length,
      0
    );
    const alreadyUsed = slotsPerCardSet.get(cardSetKey) ?? 0;
    const slotCount = Math.min(
      line.quantity,
      Math.max(0, ownedCopies - alreadyUsed)
    );
    slotsPerCardSet.set(cardSetKey, alreadyUsed + slotCount);

    const slots = Array.from({ length: slotCount }, (_, index) => {
      const choice = versions.find(
        (version) =>
          locationRank(version) < 2 &&
          (claimed.get(version.key) ?? 0) < version.copyIds.length
      );
      if (choice) {
        claimed.set(choice.key, (claimed.get(choice.key) ?? 0) + 1);
      }
      return {
        id: `${lineIndex}:${index}`,
        versions,
        defaultKey: choice?.key ?? null,
      };
    });

    return {
      line,
      cardName: cards[0]?.name ?? line.name,
      slots,
      missing: line.quantity - slotCount,
    };
  });
}

/** Copy IDs that must move into the target location for the chosen versions. */
export function copyIdsToAssign(
  matches: DeckListMatch[],
  selections: Record<string, string>,
  targetLocationId: number
) {
  const picks = new Map<string, { version: CardVersion; count: number }>();
  for (const match of matches) {
    for (const slot of match.slots) {
      const version = slot.versions.find(
        (candidate) => candidate.key === selections[slot.id]
      );
      if (!version || version.locationId === targetLocationId) {
        continue;
      }
      const pick = picks.get(version.key) ?? { version, count: 0 };
      pick.count += 1;
      picks.set(version.key, pick);
    }
  }
  return [...picks.values()].flatMap(({ version, count }) =>
    version.copyIds.slice(0, count)
  );
}
