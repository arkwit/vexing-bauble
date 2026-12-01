import type { Card, Printing } from "@/types/card";

export interface DeckListLine {
  quantity: number;
  name: string;
  setCode: string | null;
  collectorNumber: string | null;
  /** Category names, the primary one first: from Archidekt's "[Ramp,Draw]",
   * a section like "Sideboard" or MTGO's "SB:". */
  categories: string[];
  /** Moxfield's and Archidekt's "*F*" and "*E*"; left out for nonfoil. */
  finish?: "Foil" | "Etched";
}

/** A category as a list defines it. */
export interface DeckListCategory {
  name: string;
  countsInDeck: boolean;
  countsInPrice: boolean;
}

export interface DeckListText {
  lines: DeckListLine[];
  /** In order of appearance, Commander (Archidekt's "{top}") first. */
  categories: DeckListCategory[];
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

// Section headers and the category their cards go to (null: the main deck;
// "about" holds Arena's deck name, not cards).
const SECTIONS = new Map<string, string | null>([
  ["about", null],
  ["deck", null],
  ["main", null],
  ["main deck", null],
  ["maindeck", null],
  ["mainboard", null],
  ["sideboard", "Sideboard"],
  ["side", "Sideboard"],
  ["commander", "Commander"],
  ["commanders", "Commander"],
  ["companion", "Companion"],
  ["maybeboard", "Maybeboard"],
  ["maybe", "Maybeboard"],
  ["considering", "Maybeboard"],
  ["tokens", "Tokens"],
  ["attractions", "Attractions"],
  ["stickers", "Stickers"],
]);

// Categories of these names count neither towards the deck nor its price,
// unless the list says otherwise (as backend/decks.py, BOARDS).
const BOARDS = new Set([
  "sideboard",
  "maybeboard",
  "considering",
  "companion",
  "tokens",
  "attractions",
  "stickers",
]);

/** Sideboard, Maybeboard and the like: new categories of these names count
 * neither towards the deck nor its price. */
export function isBoardName(name: string) {
  return BOARDS.has(name.trim().toLocaleLowerCase());
}

export function normalizeCardName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’`]/g, "'")
    .replace(/\s*\/{1,3}\s*/g, " // ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

/** Archidekt's "Ramp,Sideboard{noDeck}{noPrice}" (inside the brackets). */
function readCategories(text: string) {
  return text
    .split(",")
    .map((part) => {
      const flags = [...part.matchAll(/\{(\w+)\}/g)].map((match) => match[1].toLowerCase());
      return { name: part.replace(/\{\w*\}/g, "").trim(), flags };
    })
    .filter((category) => category.name);
}

/** Reads a list; see readDeckList. For "Assign copies from a list", which
 * fills a location and needs no sections, the sideboard included. */
export function parseDeckList(text: string): DeckListLine[] {
  return readDeckList(text).lines;
}

const isComment = (line: string) => line.startsWith("//") || line.startsWith("#");

/**
 * Where an MTGO list's sideboard starts: MTGO writes no heading, only a
 * blank line between deck and sideboard. Only for lists that are two blocks
 * of cards, without headings, "SB:", categories or "*CMDR*", whose second
 * block has at most 15 cards. Returns the index of the second block's first
 * line, or -1.
 */
function mtgoSideboardStart(lines: string[]) {
  const blocks: { start: number; cards: number }[] = [];
  let blank = true;
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line) {
      blank = true;
      continue;
    }
    if (isComment(line)) {
      continue;
    }
    if (
      SECTIONS.has(line.replace(/:$/, "").trim().toLocaleLowerCase()) ||
      /^SB:/i.test(line) ||
      /\[[^\]]*\]|\*CMDR\*/i.test(line)
    ) {
      return -1;
    }
    if (blank) {
      blocks.push({ start: index, cards: 0 });
      blank = false;
    }
    blocks[blocks.length - 1].cards += Number(line.match(/^(\d+)\s*x?\s/i)?.[1] ?? 1);
  }
  return blocks.length === 2 && blocks[1].cards <= 15 ? blocks[1].start : -1;
}

/**
 * Reads plain, MTGO, Arena, Moxfield and Archidekt style lists, e.g.
 * "4 Lightning Bolt", "1x Sol Ring (C21) 263 *F*" or
 * "1x Opt (xln) 65 [Draw,Instants] ^Have^". Repeated cards of the same
 * printing and categories are merged. In an MTGO list, the cards after the
 * blank line are the sideboard; for a Commander deck (`commander`), one or
 * two cards there are its commanders, as MTGO keeps them in the sideboard.
 */
export function readDeckList(
  text: string,
  { commander = false }: { commander?: boolean } = {}
): DeckListText {
  const rawLines = text.split(/\r?\n/);
  const sideboardStart = mtgoSideboardStart(rawLines);
  const sideboardCards =
    sideboardStart < 0
      ? 0
      : rawLines
          .slice(sideboardStart)
          .filter((line) => line.trim() && !isComment(line.trim()))
          .reduce((total, line) => total + Number(line.trim().match(/^(\d+)\s*x?\s/i)?.[1] ?? 1), 0);
  const merged = new Map<string, DeckListLine>();
  const categories = new Map<
    string,
    DeckListCategory & { top: boolean; flagged: boolean; order: number }
  >();
  let section: string | null = null;
  let inAboutSection = false;

  function useCategory(name: string, flags: string[] | null) {
    const key = name.toLocaleLowerCase();
    let category = categories.get(key);
    if (!category) {
      category = {
        name,
        countsInDeck: !BOARDS.has(key),
        countsInPrice: !BOARDS.has(key),
        top: key === "commander",
        flagged: false,
        order: categories.size,
      };
      categories.set(key, category);
    }
    // Archidekt writes a category's flags on every line it is on.
    if (flags && flags.length > 0 && !category.flagged) {
      category.countsInDeck = !flags.includes("nodeck");
      category.countsInPrice = !flags.includes("noprice");
      category.top ||= flags.includes("top");
      category.flagged = true;
    }
    return category.name;
  }

  for (const [index, rawLine] of rawLines.entries()) {
    let line = rawLine.trim();
    if (index === sideboardStart) {
      section = commander && sideboardCards <= 2 ? "Commander" : "Sideboard";
    }
    if (!line || isComment(line)) {
      continue;
    }

    const header = line.replace(/:$/, "").trim().toLocaleLowerCase();
    if (SECTIONS.has(header)) {
      inAboutSection = header === "about";
      section = SECTIONS.get(header) ?? null;
      continue;
    }
    if (inAboutSection) {
      continue;
    }

    let lineCategories = section ? [section] : [];
    if (/^SB:\s*/i.test(line)) {
      line = line.replace(/^SB:\s*/i, "");
      lineCategories = ["Sideboard"];
    }
    const quantityMatch = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    const quantity = quantityMatch ? Number(quantityMatch[1]) : 1;
    let rest = quantityMatch ? quantityMatch[2] : line;
    if (quantity < 1) {
      continue;
    }

    // Trailing annotations: foil markers (*F*), categories ([Ramp]), tags (^x^).
    let bracketed: ReturnType<typeof readCategories> | null = null;
    let finish: DeckListLine["finish"];
    let previous;
    do {
      previous = rest;
      const annotation = rest.match(/\s+(\*[^*]+\*|\[[^\]]*\]|\^[^^]*\^)$/);
      if (annotation) {
        const [whole, value] = annotation;
        if (value.startsWith("[")) {
          bracketed = readCategories(value.slice(1, -1));
        } else if (value.toUpperCase() === "*CMDR*") {
          lineCategories = ["Commander"];
        } else if (value.toUpperCase() === "*F*") {
          finish = "Foil";
        } else if (value.toUpperCase() === "*E*") {
          finish = "Etched";
        }
        rest = rest.slice(0, -whole.length).trim();
      }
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
    const named = bracketed
      ? bracketed.map((category) => useCategory(category.name, category.flags))
      : lineCategories.map((category) => useCategory(category, null));

    const key = [
      normalizeCardName(name),
      setCode,
      collectorNumber,
      named.join(",").toLocaleLowerCase(),
      finish ?? "",
    ].join("|");
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += quantity;
    } else {
      merged.set(key, {
        quantity,
        name,
        setCode,
        collectorNumber,
        categories: named,
        ...(finish ? { finish } : {}),
      });
    }
  }

  return {
    lines: [...merged.values()],
    categories: [...categories.values()]
      .sort((left, right) => Number(right.top) - Number(left.top) || left.order - right.order)
      .map(({ name, countsInDeck, countsInPrice }) => ({ name, countsInDeck, countsInPrice })),
  };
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
