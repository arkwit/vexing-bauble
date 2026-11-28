// Format checks for a deck list (AP 3.3): card count, copies per card,
// legality and the commander's color identity. The legalities come from the
// local card catalog (Scryfall).
import type { DeckCategoryView, DeckEntryView } from "./actions";
import { isBasicLand } from "./deck-view";

export interface FormatRules {
  /** Scryfall's key in a card's legalities, e.g. "commander". */
  key: string;
  label: string;
  minCards: number;
  /** null: no upper limit. */
  maxCards: number | null;
  /** Copies of one card, basic lands aside: 1 in singleton formats. */
  maxCopies: number;
  /** Commander formats: one in the Commander category sets the colors. */
  commander: boolean;
  /** Most cards in the Sideboard category; null: not checked. */
  sideboardMax: number | null;
}

const commanderFormat = (key: string, label: string, size = 100): FormatRules => ({
  key,
  label,
  minCards: size,
  maxCards: size,
  maxCopies: 1,
  commander: true,
  sideboardMax: null,
});

const constructed = (key: string, label: string): FormatRules => ({
  key,
  label,
  minCards: 60,
  maxCards: null,
  maxCopies: 4,
  commander: false,
  sideboardMax: 15,
});

const FORMATS: Record<string, FormatRules> = Object.fromEntries(
  [
    commanderFormat("commander", "Commander"),
    commanderFormat("paupercommander", "Pauper Commander"),
    // Scryfall's "brawl" is Historic Brawl, with 100 cards.
    commanderFormat("brawl", "Brawl"),
    commanderFormat("standardbrawl", "Standard Brawl", 60),
    commanderFormat("oathbreaker", "Oathbreaker", 60),
    commanderFormat("duel", "Duel Commander"),
    commanderFormat("predh", "PreDH"),
    {
      key: "gladiator",
      label: "Gladiator",
      minCards: 100,
      maxCards: 100,
      maxCopies: 1,
      commander: false,
      sideboardMax: null,
    },
    constructed("standard", "Standard"),
    constructed("future", "Future Standard"),
    constructed("pioneer", "Pioneer"),
    constructed("modern", "Modern"),
    constructed("legacy", "Legacy"),
    constructed("vintage", "Vintage"),
    constructed("pauper", "Pauper"),
    constructed("historic", "Historic"),
    constructed("timeless", "Timeless"),
    constructed("alchemy", "Alchemy"),
    constructed("penny", "Penny Dreadful"),
    constructed("premodern", "Premodern"),
    constructed("oldschool", "Old School"),
  ].map((rules) => [rules.key, rules])
);

const ALIASES: Record<string, string> = {
  edh: "commander",
  cedh: "commander",
  pdh: "paupercommander",
  pauperedh: "paupercommander",
  historicbrawl: "brawl",
  duelcommander: "duel",
  pennydreadful: "penny",
};

/** The rules for a deck's format as typed ("Commander", "EDH", "modern"),
 * or null for formats this check does not know. */
export function rulesFor(format: string | null | undefined): FormatRules | null {
  const key = (format ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  return FORMATS[ALIASES[key] ?? key] ?? null;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

/** Copies of a card a deck may have: basic lands and cards that say "A deck
 * can have any number of cards named …" any, "up to seven" seven. */
export function copyLimit(
  entry: Pick<DeckEntryView, "type_line" | "oracle_text">,
  rules: FormatRules
) {
  if (isBasicLand(entry.type_line)) {
    return Infinity;
  }
  const text = entry.oracle_text ?? "";
  if (/a deck can have any number of cards named/i.test(text)) {
    return Infinity;
  }
  const upTo = text.match(/a deck can have up to (\w+) cards named/i);
  if (upTo) {
    return NUMBER_WORDS[upTo[1].toLowerCase()] ?? (Number(upTo[1]) || rules.maxCopies);
  }
  return rules.maxCopies;
}

export interface FormatIssue {
  kind: "size" | "copies" | "legality" | "commander" | "identity" | "sideboard";
  severity: "error" | "warning";
  title: string;
  /** The cards concerned, with what is wrong about each. */
  cards: { name: string; detail: string }[];
}

const COMMANDER_CATEGORIES = new Set(["commander", "commanders", "oathbreaker"]);
const COLOR_ORDER = "WUBRG";

function colorList(colors: Iterable<string>) {
  const sorted = [...new Set(colors)].sort(
    (left, right) => COLOR_ORDER.indexOf(left) - COLOR_ORDER.indexOf(right)
  );
  return sorted.length ? sorted.join(" ") : "colorless";
}

/** What keeps the deck from being legal in its format; empty if nothing.
 * The deck is what counts towards it; in formats with a sideboard, the
 * Sideboard category is checked for copies and legality too. */
export function checkFormat(
  deck: { entries: DeckEntryView[]; categories: DeckCategoryView[] },
  rules: FormatRules
): FormatIssue[] {
  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const mainOf = (entry: DeckEntryView) => {
    const primary = entry.categories.find((item) => item.is_primary);
    return primary ? categories.get(primary.category_id) : undefined;
  };
  const inDeck = deck.entries.filter((entry) => mainOf(entry)?.counts_in_deck ?? true);
  const sideboard = deck.entries.filter(
    (entry) => mainOf(entry)?.name.toLocaleLowerCase() === "sideboard" && !inDeck.includes(entry)
  );
  const checked = rules.sideboardMax === null ? inDeck : [...inDeck, ...sideboard];
  const issues: FormatIssue[] = [];

  const size = inDeck.reduce((total, entry) => total + entry.quantity, 0);
  if (size < rules.minCards || (rules.maxCards !== null && size > rules.maxCards)) {
    issues.push({
      kind: "size",
      severity: "error",
      title:
        rules.maxCards === rules.minCards
          ? `${rules.label} decks have exactly ${rules.minCards} cards; this one has ${size}.`
          : `${rules.label} decks have at least ${rules.minCards} cards; this one has ${size}.`,
      cards: [],
    });
  }

  // Copies per card, over all its printings and categories.
  const byCard = new Map<number, { entry: DeckEntryView; quantity: number }>();
  for (const entry of checked) {
    const counted = byCard.get(entry.card_id) ?? { entry, quantity: 0 };
    counted.quantity += entry.quantity;
    byCard.set(entry.card_id, counted);
  }
  const tooMany = [...byCard.values()]
    .map(({ entry, quantity }) => {
      const limit =
        entry.legalities[rules.key] === "restricted" ? 1 : copyLimit(entry, rules);
      return { entry, quantity, limit };
    })
    .filter(({ quantity, limit }) => quantity > limit);
  if (tooMany.length > 0) {
    issues.push({
      kind: "copies",
      severity: "error",
      title:
        rules.maxCopies === 1
          ? `${rules.label} is singleton: one copy of each card, basic lands aside.`
          : `At most ${rules.maxCopies} copies of a card, basic lands aside.`,
      cards: tooMany.map(({ entry, quantity, limit }) => ({
        name: entry.card_name,
        detail: `${quantity} of ${limit}`,
      })),
    });
  }

  const illegal = [...byCard.values()]
    .map(({ entry }) => ({ entry, status: entry.legalities[rules.key] }))
    // Cards the catalog has no legalities for are not judged.
    .filter(({ status }) => status !== undefined && status !== "legal" && status !== "restricted");
  if (illegal.length > 0) {
    issues.push({
      kind: "legality",
      severity: "error",
      title: `Not legal in ${rules.label}.`,
      cards: illegal.map(({ entry, status }) => ({
        name: entry.card_name,
        detail: status === "banned" ? "banned" : "not legal",
      })),
    });
  }

  if (rules.commander) {
    const commanders = inDeck.filter((entry) =>
      COMMANDER_CATEGORIES.has(mainOf(entry)?.name.toLocaleLowerCase() ?? "")
    );
    if (commanders.length === 0) {
      issues.push({
        kind: "commander",
        severity: "warning",
        title: "No commander: put yours in a category named “Commander” to check colors.",
        cards: [],
      });
    } else {
      const identity = new Set(commanders.flatMap((entry) => entry.color_identity));
      const outside = inDeck.filter(
        (entry) =>
          !commanders.includes(entry) &&
          entry.color_identity.some((color) => !identity.has(color))
      );
      if (outside.length > 0) {
        issues.push({
          kind: "identity",
          severity: "error",
          title: `Outside the color identity of ${commanders
            .map((entry) => entry.card_name)
            .join(" and ")} (${colorList(identity)}).`,
          cards: outside.map((entry) => ({
            name: entry.card_name,
            detail: colorList(entry.color_identity.filter((color) => !identity.has(color))),
          })),
        });
      }
    }
  }

  if (rules.sideboardMax !== null) {
    const sideboardSize = sideboard.reduce((total, entry) => total + entry.quantity, 0);
    if (sideboardSize > rules.sideboardMax) {
      issues.push({
        kind: "sideboard",
        severity: "error",
        title: `The sideboard has ${sideboardSize} cards; at most ${rules.sideboardMax} are allowed.`,
        cards: [],
      });
    }
  }
  return issues;
}
