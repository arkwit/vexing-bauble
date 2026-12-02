import { compareText } from "./locale";
import type { Card, Printing } from "@/types/card";

export type FilterOperator =
  | "contains"
  | "equals"
  | "is-not"
  | "at-least"
  | "at-most";
export type FilterGroupOperator = "and" | "or";
export type ColorMatchMode = "include" | "exactly" | "at-most";
export type FilterFieldKind =
  | "text"
  | "number"
  | "number-text"
  | "date"
  | "select"
  | "boolean"
  | "legality"
  | "type";

export type FilterRule = {
  id: string;
  field: string;
  operator: FilterOperator;
  value: string;
  format?: string;
};

export type FilterGroup = {
  id: string;
  operator: FilterGroupOperator;
  rules: FilterRule[];
};

export type FilterField = {
  key: string;
  label: string;
  kind: FilterFieldKind;
  source: "card" | "card-data" | "printing" | "printing-data";
  property: string;
  options?: string[];
};

export const COLOR_FILTERS = [
  { value: "W", label: "White" },
  { value: "U", label: "Blue" },
  { value: "B", label: "Black" },
  { value: "R", label: "Red" },
  { value: "G", label: "Green" },
  { value: "C", label: "Colorless" },
];
const colors = COLOR_FILTERS.map((color) => color.value);

export const NO_DEFAULT_FORMAT = "none";
export const FORMAT_OPTIONS = [
  { value: "standard", label: "Standard" },
  { value: "future", label: "Future" },
  { value: "historic", label: "Historic" },
  { value: "timeless", label: "Timeless" },
  { value: "gladiator", label: "Gladiator" },
  { value: "pioneer", label: "Pioneer" },
  { value: "explorer", label: "Explorer" },
  { value: "modern", label: "Modern" },
  { value: "legacy", label: "Legacy" },
  { value: "pauper", label: "Pauper" },
  { value: "vintage", label: "Vintage" },
  { value: "penny", label: "Penny Dreadful" },
  { value: "commander", label: "Commander" },
  { value: "oathbreaker", label: "Oathbreaker" },
  { value: "brawl", label: "Brawl" },
  { value: "standardbrawl", label: "Standard Brawl" },
  { value: "alchemy", label: "Alchemy" },
  { value: "paupercommander", label: "Pauper Commander" },
  { value: "duel", label: "Duel Commander" },
  { value: "oldschool", label: "Old School" },
  { value: "premodern", label: "Premodern" },
  { value: "predh", label: "Pre-EDH" },
];
export const LEGALITY_OPTIONS = [
  { value: "legal", label: "Legal" },
  { value: "not_legal", label: "Not legal" },
  { value: "restricted", label: "Restricted" },
  { value: "banned", label: "Banned" },
];

export const FILTER_FIELDS: FilterField[] = [
  {
    key: "color_identity",
    label: "Color identity",
    kind: "select",
    source: "card-data",
    property: "color_identity",
    options: colors,
  },
  {
    key: "colors",
    label: "Card colors",
    kind: "select",
    source: "card-data",
    property: "colors",
    options: colors,
  },
  {
    key: "color_indicator",
    label: "Color indicator",
    kind: "select",
    source: "card-data",
    property: "color_indicator",
    options: colors,
  },
  {
    key: "type_line",
    label: "Card type",
    kind: "type",
    source: "card",
    property: "type_line",
  },
  {
    key: "mana_cost",
    label: "Mana cost",
    kind: "text",
    source: "card-data",
    property: "mana_cost",
  },
  {
    key: "mana_value",
    label: "Mana value",
    kind: "number",
    source: "card-data",
    property: "mana_value",
  },
  {
    key: "power",
    label: "Power",
    kind: "number-text",
    source: "card-data",
    property: "power",
  },
  {
    key: "toughness",
    label: "Toughness",
    kind: "number-text",
    source: "card-data",
    property: "toughness",
  },
  {
    key: "loyalty",
    label: "Loyalty",
    kind: "number-text",
    source: "card-data",
    property: "loyalty",
  },
  {
    key: "defense",
    label: "Defense",
    kind: "number-text",
    source: "card-data",
    property: "defense",
  },
  {
    key: "hand_modifier",
    label: "Hand modifier",
    kind: "number-text",
    source: "card-data",
    property: "hand_modifier",
  },
  {
    key: "life_modifier",
    label: "Life modifier",
    kind: "number-text",
    source: "card-data",
    property: "life_modifier",
  },
  {
    key: "edhrec_rank",
    label: "EDHREC rank",
    kind: "number",
    source: "card-data",
    property: "edhrec_rank",
  },
  {
    key: "penny_rank",
    label: "Penny Dreadful rank",
    kind: "number",
    source: "card-data",
    property: "penny_rank",
  },
  {
    key: "set_code",
    label: "Set code",
    kind: "select",
    source: "printing",
    property: "set_code",
  },
  // Set name and rarity are the printing's own: /collection leaves Scryfall's
  // copies of them out of filter_data (backend/collection_data.py).
  {
    key: "set_name",
    label: "Set name",
    kind: "select",
    source: "printing",
    property: "set_name",
  },
  {
    key: "rarity",
    label: "Rarity",
    kind: "select",
    source: "printing",
    property: "rarity",
    options: ["common", "uncommon", "rare", "special", "mythic"],
  },
  {
    key: "legality",
    label: "Format legality",
    kind: "legality",
    source: "card-data",
    property: "legalities",
  },
  {
    key: "keywords",
    label: "Keyword ability",
    kind: "select",
    source: "card-data",
    property: "keywords",
  },
  {
    key: "produced_mana",
    label: "Mana produced",
    kind: "select",
    source: "card-data",
    property: "produced_mana",
    options: colors,
  },
  {
    key: "oracle_text",
    label: "Oracle text",
    kind: "text",
    source: "card",
    property: "oracle_text",
  },
  {
    key: "flavor_text",
    label: "Flavor text",
    kind: "text",
    source: "printing-data",
    property: "flavor_text",
  },
  {
    key: "artist",
    label: "Artist",
    kind: "select",
    source: "printing-data",
    property: "artist",
  },
  {
    key: "language",
    label: "Language",
    kind: "select",
    source: "printing-data",
    property: "lang",
  },
  {
    key: "finishes",
    label: "Available finishes",
    kind: "select",
    source: "printing-data",
    property: "finishes",
  },
  {
    key: "collector_number",
    label: "Collector number",
    kind: "text",
    source: "printing",
    property: "collector_number",
  },
  {
    key: "released_at",
    label: "Release date",
    kind: "date",
    source: "printing-data",
    property: "released_at",
  },
  {
    key: "frame",
    label: "Frame",
    kind: "select",
    source: "printing-data",
    property: "frame",
  },
  {
    key: "frame_effects",
    label: "Frame effect",
    kind: "select",
    source: "printing-data",
    property: "frame_effects",
  },
  {
    key: "border_color",
    label: "Border color",
    kind: "select",
    source: "printing-data",
    property: "border_color",
  },
  {
    key: "set_type",
    label: "Set type",
    kind: "select",
    source: "printing-data",
    property: "set_type",
  },
  {
    key: "layout",
    label: "Card layout",
    kind: "select",
    source: "printing-data",
    property: "layout",
  },
  {
    key: "security_stamp",
    label: "Security stamp",
    kind: "select",
    source: "printing-data",
    property: "security_stamp",
  },
  {
    key: "image_status",
    label: "Image status",
    kind: "select",
    source: "printing-data",
    property: "image_status",
  },
  {
    key: "illustration_id",
    label: "Illustration ID",
    kind: "text",
    source: "printing-data",
    property: "illustration_id",
  },
  {
    key: "flavor_name",
    label: "Flavor name",
    kind: "text",
    source: "printing-data",
    property: "flavor_name",
  },
  {
    key: "watermark",
    label: "Watermark",
    kind: "select",
    source: "printing-data",
    property: "watermark",
  },
  {
    key: "promo_types",
    label: "Promo type",
    kind: "select",
    source: "printing-data",
    property: "promo_types",
  },
  {
    key: "games",
    label: "Game",
    kind: "select",
    source: "printing-data",
    property: "games",
  },
  {
    key: "price_eur",
    label: "Nonfoil price (€)",
    kind: "number",
    source: "printing-data",
    property: "prices.eur",
  },
  {
    key: "price_eur_foil",
    label: "Foil price (€)",
    kind: "number",
    source: "printing-data",
    property: "prices.eur_foil",
  },
  {
    key: "price_eur_etched",
    label: "Etched price (€)",
    kind: "number",
    source: "printing-data",
    property: "prices.eur_etched",
  },
  {
    key: "reserved",
    label: "Reserved List",
    kind: "boolean",
    source: "card-data",
    property: "reserved",
  },
  {
    key: "game_changer",
    label: "Game changer",
    kind: "boolean",
    source: "card-data",
    property: "game_changer",
  },
  {
    key: "full_art",
    label: "Full art",
    kind: "boolean",
    source: "printing-data",
    property: "full_art",
  },
  {
    key: "textless",
    label: "Textless",
    kind: "boolean",
    source: "printing-data",
    property: "textless",
  },
  {
    key: "oversized",
    label: "Oversized",
    kind: "boolean",
    source: "printing-data",
    property: "oversized",
  },
  {
    key: "promo",
    label: "Promo",
    kind: "boolean",
    source: "printing-data",
    property: "promo",
  },
  {
    key: "digital",
    label: "Digital",
    kind: "boolean",
    source: "printing-data",
    property: "digital",
  },
  {
    key: "reprint",
    label: "Reprint",
    kind: "boolean",
    source: "printing-data",
    property: "reprint",
  },
  {
    key: "variation",
    label: "Art variation",
    kind: "boolean",
    source: "printing-data",
    property: "variation",
  },
  {
    key: "booster",
    label: "Booster-legal",
    kind: "boolean",
    source: "printing-data",
    property: "booster",
  },
  {
    key: "story_spotlight",
    label: "Story spotlight",
    kind: "boolean",
    source: "printing-data",
    property: "story_spotlight",
  },
  {
    key: "content_warning",
    label: "Content warning",
    kind: "text",
    source: "printing-data",
    property: "content_warning",
  },
];

export const FILTER_FIELD_GROUPS = [
  {
    label: "Card details",
    fields: FILTER_FIELDS.filter(
      (field) =>
        (field.source === "card" || field.source === "card-data") &&
        field.kind !== "legality" &&
        !["edhrec_rank", "penny_rank", "reserved", "game_changer"].includes(
          field.key
        )
    ),
  },
  {
    label: "Card metadata",
    fields: FILTER_FIELDS.filter((field) =>
      ["edhrec_rank", "penny_rank", "reserved", "game_changer"].includes(
        field.key
      )
    ),
  },
  {
    label: "Format legality",
    fields: FILTER_FIELDS.filter((field) => field.kind === "legality"),
  },
  {
    label: "Printing",
    fields: FILTER_FIELDS.filter(
      (field) =>
        (field.source === "printing" || field.source === "printing-data") &&
        !field.property.startsWith("prices.")
    ),
  },
  {
    label: "Prices",
    fields: FILTER_FIELDS.filter((field) =>
      field.property.startsWith("prices.")
    ),
  },
].filter((group) => group.fields.length > 0);

export function isFilterRuleComplete(rule: FilterRule) {
  const field = FILTER_FIELDS.find((option) => option.key === rule.field);
  if (field?.kind === "boolean") {
    return true;
  }
  return (
    rule.value.trim().length > 0 &&
    (field?.kind !== "legality" || Boolean(rule.format))
  );
}

// Keep catalogued multiword subtype names intact when parsing type lines.
const SCRYFALL_MULTIWORD_SUBTYPES = ["Time Lord"].map((value) => ({
  value,
  words: value.split(/\s+/),
}));

function parseScryfallSubtypes(subtypeLine: string) {
  const words = subtypeLine.trim().split(/\s+/).filter(Boolean);
  const subtypes: string[] = [];

  for (let index = 0; index < words.length; ) {
    const multiwordSubtype = SCRYFALL_MULTIWORD_SUBTYPES.find(
      ({ words: type }) =>
        type.every(
          (word, offset) =>
            words[index + offset] !== undefined &&
            normalize(words[index + offset]) === normalize(word)
        )
    );
    if (multiwordSubtype) {
      subtypes.push(multiwordSubtype.value);
      index += multiwordSubtype.words.length;
    } else {
      subtypes.push(words[index]);
      index += 1;
    }
  }

  return subtypes;
}

export function getCardTypeSuggestions(cards: Card[]) {
  const supertypes = new Set<string>();
  const cardTypes = new Set<string>();
  const subtypeSuggestions = new Set<string>();
  const cardTypesWithSubtypes = [
    "Artifact",
    "Battle",
    "Creature",
    "Enchantment",
    "Instant",
    "Kindred",
    "Land",
    "Planeswalker",
    "Sorcery",
    "Tribal",
  ];
  const cardTypeByLowercase = new Map(
    cardTypesWithSubtypes.map((type) => [type.toLocaleLowerCase(), type])
  );
  const subtypeSuggestionsByCardType: Record<string, Set<string>> =
    Object.fromEntries(
      cardTypesWithSubtypes.map((type) => [type, new Set<string>()])
    );
  const knownSupertypes = new Set([
    "basic",
    "legendary",
    "ongoing",
    "snow",
    "world",
  ]);

  for (const card of cards) {
    if (!card.type_line) {
      continue;
    }

    for (const face of card.type_line.split("//")) {
      const [mainTypes, subtypeLine = ""] = face.split("—", 2);
      const mainTypeNames = mainTypes.trim().split(/\s+/).filter(Boolean);
      for (const type of mainTypeNames) {
        (knownSupertypes.has(type.toLocaleLowerCase())
          ? supertypes
          : cardTypes
        ).add(type);
      }

      const faceCardTypes = Array.from(
        new Set(
          mainTypeNames.flatMap((type) => {
            const cardType = cardTypeByLowercase.get(type.toLocaleLowerCase());
            return cardType ? [cardType] : [];
          })
        )
      );
      for (const subtype of parseScryfallSubtypes(subtypeLine)) {
        subtypeSuggestions.add(subtype);
        for (const cardType of faceCardTypes) {
          subtypeSuggestionsByCardType[cardType].add(subtype);
        }
      }
    }
  }

  const sortAlphabetically = (values: Set<string>) =>
    Array.from(values).sort(compareText);

  return {
    supertypes: sortAlphabetically(supertypes),
    cardTypes: sortAlphabetically(cardTypes),
    subtypes: sortAlphabetically(subtypeSuggestions),
    subtypesByCardType: Object.fromEntries(
      Object.entries(subtypeSuggestionsByCardType).map(([type, suggestions]) => [
        type,
        sortAlphabetically(suggestions),
      ])
    ),
  };
}

export function getFilterField(key: string) {
  return FILTER_FIELDS.find((field) => field.key === key) ?? FILTER_FIELDS[0];
}

/**
 * A card's colors or color identity. Transform and modal DFCs have no
 * top-level `colors`: Scryfall lists them per face, so the faces are combined.
 */
export function getCardColors(
  card: Card,
  property: "colors" | "color_identity"
): string[] | undefined {
  const value = card.filter_data?.[property];
  if (Array.isArray(value)) {
    return value.filter((color): color is string => typeof color === "string");
  }

  const faces = card.filter_data?.card_faces;
  if (property !== "colors" || !Array.isArray(faces)) {
    return undefined;
  }
  const faceColors = faces.flatMap((face) => {
    const colors =
      face && typeof face === "object"
        ? (face as Record<string, unknown>).colors
        : undefined;
    return Array.isArray(colors) ? [colors] : [];
  });
  if (faceColors.length === 0) {
    return undefined;
  }
  return Array.from(
    new Set(
      faceColors
        .flat()
        .filter((color): color is string => typeof color === "string")
    )
  );
}

/**
 * A card's status in a format ("legal", "not_legal", "restricted" or
 * "banned"), or undefined if Scryfall does not list the format. /collection
 * sends the legalities grouped by status, {"legal": ["commander", ...]}, to
 * save space; Scryfall's own form, {"commander": "legal", ...}, works too.
 */
export function getLegality(card: Card, format: string): string | undefined {
  const legalities = card.filter_data?.legalities;
  if (!legalities || typeof legalities !== "object") {
    return undefined;
  }
  for (const [key, value] of Object.entries(legalities)) {
    if (Array.isArray(value)) {
      if (value.includes(format)) {
        return key;
      }
    } else if (key === format) {
      return typeof value === "string" ? value : undefined;
    }
  }
  return undefined;
}

export function getFilterFieldValue(
  card: Card,
  printing: Printing,
  field: FilterField
): unknown {
  if (field.key === "colors") {
    return getCardColors(card, "colors");
  }

  let source: unknown;
  switch (field.source) {
    case "card":
      source = card;
      break;
    case "card-data":
      source = card.filter_data;
      break;
    case "printing":
      source = printing;
      break;
    case "printing-data":
      source = printing.filter_data;
      break;
  }

  if (!source || typeof source !== "object") {
    return undefined;
  }

  const data = source as Record<string, unknown>;
  const value = field.property.split(".").reduce<unknown>((current, key) => {
    return current && typeof current === "object"
      ? (current as Record<string, unknown>)[key]
      : undefined;
  }, source);

  // /collection leaves these flags out when false; Scryfall always has them.
  if (field.kind === "boolean" && value === undefined) {
    return false;
  }
  if (field.key === "mana_value" && value === undefined) {
    return data.cmc;
  }
  if (
    (value === undefined || value === null) &&
    field.source === "card-data" &&
    !field.property.includes(".") &&
    Array.isArray(data.card_faces)
  ) {
    const faceValues = data.card_faces.flatMap((face) => {
      if (!face || typeof face !== "object") {
        return [];
      }
      const faceValue = (face as Record<string, unknown>)[field.property];
      return faceValue === undefined || faceValue === null
        ? []
        : Array.isArray(faceValue)
          ? faceValue
          : [faceValue];
    });
    if (faceValues.length > 0) {
      return faceValues;
    }
  }
  return value;
}

function normalize(value: string) {
  return value.trim().toLocaleLowerCase();
}

function typeLineHasType(typeLine: string, query: string) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) {
    return false;
  }

  return typeLine.split("//").some((face) => {
    const [mainTypes, subtypeLine = ""] = face.split("—", 2);
    const typeNames = [
      ...mainTypes.trim().split(/\s+/).filter(Boolean),
      ...parseScryfallSubtypes(subtypeLine),
    ];
    return typeNames.some(
      (type) => normalize(type) === normalizedQuery
    );
  });
}

function matchesRule(
  card: Card,
  printing: Printing,
  rule: FilterRule
): boolean {
  const field = getFilterField(rule.field);
  if (field.kind === "legality") {
    if (!rule.format) {
      return false;
    }
    const legality = getLegality(card, rule.format);
    return (
      legality !== undefined && normalize(legality) === normalize(rule.value)
    );
  }

  if (field.kind === "type") {
    const typeLine = card.type_line;
    if (!typeLine) {
      return false;
    }
    const matches = typeLineHasType(typeLine, rule.value);
    return rule.operator === "is-not" ? !matches : matches;
  }

  const rawValue = getFilterFieldValue(card, printing, field);
  if (rawValue === null || rawValue === undefined) {
    return false;
  }

  if (field.kind === "boolean") {
    if (typeof rawValue !== "boolean") {
      return false;
    }
    return rule.operator === "is-not" ? !rawValue : rawValue;
  }

  const candidates = Array.isArray(rawValue) ? rawValue : [rawValue];
  const query = normalize(rule.value);
  if (!query) {
    return true;
  }

  if (
    query === "c" &&
    (field.key === "colors" || field.key === "color_identity") &&
    Array.isArray(rawValue) &&
    rawValue.length === 0
  ) {
    return true;
  }

  if (rule.operator === "contains") {
    return candidates.some((candidate) =>
      typeof candidate === "string"
        ? normalize(candidate).includes(query)
        : normalize(String(candidate)) === query
    );
  }

  if (rule.operator === "equals") {
    return candidates.some(
      (candidate) => normalize(String(candidate)) === query
    );
  }

  if (field.kind === "date") {
    return candidates.some((candidate) => {
      if (typeof candidate !== "string") {
        return false;
      }
      return rule.operator === "at-least"
        ? candidate >= rule.value
        : candidate <= rule.value;
    });
  }

  const target = Number(rule.value);
  if (!Number.isFinite(target)) {
    return false;
  }
  return candidates.some((candidate) => {
    const value = Number(candidate);
    if (!Number.isFinite(value)) {
      return false;
    }
    return rule.operator === "at-least" ? value >= target : value <= target;
  });
}

export function matchesFilterGroups(
  card: Card,
  printing: Printing,
  groups: FilterGroup[],
  groupOperator: FilterGroupOperator,
  colorGroupResult?: boolean
) {
  const activeGroups = groups
    .map((group) => ({
      ...group,
      rules: group.rules.filter(isFilterRuleComplete),
    }))
    .filter((group) => group.rules.length > 0)
    .map((group) =>
      group.operator === "and"
        ? group.rules.every((rule) => matchesRule(card, printing, rule))
        : group.rules.some((rule) => matchesRule(card, printing, rule))
    );

  if (colorGroupResult !== undefined) {
    activeGroups.push(colorGroupResult);
  }
  if (activeGroups.length === 0) {
    return true;
  }

  return groupOperator === "and"
    ? activeGroups.every(Boolean)
    : activeGroups.some(Boolean);
}

export function matchesColorSelection(
  card: Card,
  selectedColors: string[],
  useColorIdentity: boolean,
  mode: ColorMatchMode
) {
  if (selectedColors.length === 0) {
    return true;
  }

  const rawColors = getCardColors(
    card,
    useColorIdentity ? "color_identity" : "colors"
  );
  if (!rawColors) {
    return false;
  }

  const actualColors = new Set(
    rawColors
      .map((color) => color.toUpperCase())
      .filter((color) => color !== "C")
  );
  const selected = new Set(selectedColors.map((color) => color.toUpperCase()));

  if (selected.has("C")) {
    return actualColors.size === 0;
  }

  if (mode === "include") {
    return [...selected].every((color) => actualColors.has(color));
  }
  if (mode === "exactly") {
    return (
      actualColors.size === selected.size &&
      [...selected].every((color) => actualColors.has(color))
    );
  }
  return [...actualColors].every((color) => selected.has(color));
}

export function formatFilterOption(value: string) {
  const labels: Record<string, string> = {
    W: "W — White",
    U: "U — Blue",
    B: "B — Black",
    R: "R — Red",
    G: "G — Green",
    C: "C — Colorless",
    legal: "Legal",
    not_legal: "Not legal",
    restricted: "Restricted",
    banned: "Banned",
    en: "English",
    jp: "Japanese",
    nonfoil: "Nonfoil",
    foil: "Foil",
    etched: "Etched",
  };
  return labels[value] ?? value;
}
