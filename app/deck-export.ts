// A deck list as text for Archidekt, Moxfield, MTG Arena and the like. Each
// format reads back in with readDeckList (deck-list.ts).
import { compareText } from "./locale";
import type { DeckCategoryView, DeckEntryView, DeckView } from "./actions";

export type DeckTextFormat = "printings" | "archidekt" | "names";

export const DECK_TEXT_FORMATS: {
  value: DeckTextFormat;
  label: string;
  help: string;
}[] = [
  {
    value: "printings",
    label: "With printings (Moxfield, MTG Arena)",
    help: "“1 Sol Ring (C21) 263”, in sections: Commander, Deck, Sideboard, Maybeboard.",
  },
  {
    value: "archidekt",
    label: "Archidekt, with categories",
    help: "“1x Sol Ring (c21) 263 [Ramp]”, with every category of a card, the main one first.",
  },
  {
    value: "names",
    label: "Card names only",
    help: "“1 Sol Ring”, in the same sections; for sharing or other sites.",
  },
];

type Section =
  | "Commander"
  | "Companion"
  | "Deck"
  | "Sideboard"
  | "Maybeboard"
  | "Tokens"
  | "Attractions"
  | "Stickers";
const SECTION_ORDER: Section[] = [
  "Commander",
  "Companion",
  "Deck",
  "Sideboard",
  "Maybeboard",
  "Tokens",
  "Attractions",
  "Stickers",
];
// Categories with these names get their own section, as Arena writes the
// companion; readDeckList knows them all.
const OWN_SECTIONS = new Map<string, Section>([
  ["companion", "Companion"],
  ["tokens", "Tokens"],
  ["attractions", "Attractions"],
  ["stickers", "Stickers"],
]);

function primaryOf(entry: DeckEntryView, categories: Map<number, DeckCategoryView>) {
  const primary = entry.categories.find((item) => item.is_primary);
  return primary ? categories.get(primary.category_id) : undefined;
}

function sectionOf(category: DeckCategoryView | undefined): Section {
  if (!category) {
    return "Deck";
  }
  const name = category.name.toLocaleLowerCase();
  if (name === "commander" || name === "commanders") {
    return "Commander";
  }
  if (category.counts_in_deck) {
    return "Deck";
  }
  if (OWN_SECTIONS.has(name)) {
    return OWN_SECTIONS.get(name)!;
  }
  if (name === "sideboard") {
    return "Sideboard";
  }
  // Other boards: a sideboard is bought along, a maybeboard is not.
  return /maybe|consider/.test(name) || !category.counts_in_price ? "Maybeboard" : "Sideboard";
}

/** Archidekt's flags after a category name, e.g. "Sideboard{noDeck}{noPrice}".
 * The backend refuses , [ ] { } in names; should one have them anyway, they
 * go, so that the name does not split into several on reading back. */
function archidektCategory(category: DeckCategoryView) {
  return (
    category.name.replace(/[,[\]{}]+/g, " ").replace(/\s+/g, " ").trim() +
    (category.name.toLocaleLowerCase() === "commander" ? "{top}" : "") +
    (category.counts_in_deck ? "" : "{noDeck}") +
    (category.counts_in_price ? "" : "{noPrice}")
  );
}

const byCardName = (left: DeckEntryView, right: DeckEntryView) =>
  compareText(left.card_name, right.card_name);

export function deckListText(deck: DeckView, format: DeckTextFormat): string {
  const categories = new Map(deck.categories.map((category) => [category.id, category]));

  if (format === "archidekt") {
    const position = (entry: DeckEntryView) =>
      primaryOf(entry, categories)?.position ?? Number.MAX_SAFE_INTEGER;
    const lines = [...deck.entries]
      .sort((left, right) => position(left) - position(right) || byCardName(left, right))
      .map((entry) => {
        const printing = entry.set_code
          ? ` (${entry.set_code.toLocaleLowerCase()}) ${entry.collector_number}`
          : "";
        const names = entry.categories
          .map((item) => categories.get(item.category_id))
          .filter((category) => category !== undefined)
          .map(archidektCategory)
          .join(",");
        return `${entry.quantity}x ${entry.card_name}${printing}${names ? ` [${names}]` : ""}`;
      });
    return lines.length ? `${lines.join("\n")}\n` : "";
  }

  const sections = new Map<Section, Map<string, number>>(
    SECTION_ORDER.map((section) => [section, new Map()])
  );
  for (const entry of [...deck.entries].sort(byCardName)) {
    const lines = sections.get(sectionOf(primaryOf(entry, categories)))!;
    // Names only: printings of a card become one line.
    const text =
      format === "printings" && entry.set_code
        ? `${entry.card_name} (${entry.set_code.toUpperCase()}) ${entry.collector_number}`
        : entry.card_name;
    lines.set(text, (lines.get(text) ?? 0) + entry.quantity);
  }

  const filled = SECTION_ORDER.filter((section) => sections.get(section)!.size > 0);
  const blocks = filled.map((section) => {
    const lines = [...sections.get(section)!].map(([text, quantity]) => `${quantity} ${text}`);
    // A list that is all deck needs no heading.
    return filled.length > 1 ? [section, ...lines].join("\n") : lines.join("\n");
  });
  return blocks.length ? `${blocks.join("\n\n")}\n` : "";
}

/** The list grouped by main category in deck order, Uncategorized last: the
 * deck page's Text view. Not meant for importing elsewhere (headings like
 * "Ramp (10)" are no card lines). */
export function deckTextByCategory(deck: DeckView): string {
  const categories = new Map(deck.categories.map((category) => [category.id, category]));
  const groups = new Map<number | null, DeckEntryView[]>();
  for (const entry of [...deck.entries].sort(byCardName)) {
    const key = primaryOf(entry, categories)?.id ?? null;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const order = [
    ...[...deck.categories]
      .sort((left, right) => left.position - right.position)
      .map((category) => category.id),
    null,
  ];
  return order
    .filter((key) => groups.has(key))
    .map((key) => {
      const entries = groups.get(key)!;
      const category = key === null ? undefined : categories.get(key);
      const quantity = entries.reduce((total, entry) => total + entry.quantity, 0);
      const heading = `${category?.name ?? "Uncategorized"} (${quantity}${
        category && !category.counts_in_deck ? ", not counted" : ""
      })`;
      return [heading, ...entries.map((entry) => `${entry.quantity} ${entry.card_name}`)].join("\n");
    })
    .join("\n\n");
}

/** "Sauron Deck.txt", without characters file systems refuse. */
export function deckFileName(deckName: string) {
  const safe = deckName.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${safe || "Deck"}.txt`;
}
