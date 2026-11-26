import type { Card, Printing } from "@/types/card";
import {
  FILTER_FIELDS,
  getCardColors,
  getFilterField,
  getFilterFieldValue,
} from "./card-filters";

type SearchPredicate = {
  field: string;
  operator: string;
  value: string;
  negated: boolean;
};

type SearchExpression =
  | { kind: "predicate"; predicate: SearchPredicate }
  | { kind: "not"; expression: SearchExpression }
  | {
      kind: "and" | "or";
      left: SearchExpression;
      right: SearchExpression;
    };

type SearchToken = {
  kind: "term" | "left-paren" | "right-paren";
  value: string;
};

type QueryParseResult = {
  matches: (card: Card, printing: Printing) => boolean;
  unsupportedTerms: string[];
  syntaxErrors: string[];
};

const FIELD_ALIASES: Record<string, string> = {
  a: "artist",
  artist: "artist",
  artistname: "artist",
  b: "border",
  border: "border",
  banned: "banned",
  c: "color",
  color: "color",
  colors: "color",
  cn: "collector_number",
  collector: "collector_number",
  date: "released_at",
  e: "set",
  edhrec: "edhrec_rank",
  edhrecrank: "edhrec_rank",
  edition: "set",
  f: "format",
  flavor: "flavor_text",
  frame: "frame",
  ft: "flavor_text",
  game: "games",
  has: "has",
  id: "color_identity",
  identity: "color_identity",
  in: "in",
  is: "is",
  keyword: "keywords",
  keywords: "keywords",
  kw: "keywords",
  lang: "language",
  language: "language",
  legal: "format",
  legality: "format",
  loyalty: "loyalty",
  loy: "loyalty",
  m: "mana_cost",
  mana: "mana_cost",
  manavalue: "mana_value",
  mv: "mana_value",
  name: "name",
  number: "collector_number",
  o: "oracle_text",
  oracle: "oracle_text",
  pow: "power",
  power: "power",
  produces: "produced_mana",
  pt: "power_toughness",
  powtou: "power_toughness",
  r: "rarity",
  rarity: "rarity",
  restricted: "restricted",
  s: "set",
  set: "set",
  stamp: "security_stamp",
  t: "type",
  tou: "toughness",
  toughness: "toughness",
  type: "type",
  usd: "price_usd",
  eur: "price_eur",
  year: "year",
};

const COLOR_NICKNAMES: Record<string, string> = {
  abzan: "WBG",
  aggression: "BRGW",
  altruism: "WUGB",
  artifice: "UBRW",
  azorius: "WU",
  bant: "GWU",
  boros: "RW",
  chaos: "UBRG",
  dimir: "UB",
  esper: "WUB",
  golgari: "BG",
  growth: "GWUR",
  gruul: "RG",
  grixis: "UBR",
  izzet: "UR",
  jeskai: "URW",
  jund: "BRG",
  mardu: "RWB",
  naya: "RGW",
  orzhov: "WB",
  rakdos: "BR",
  selesnya: "GW",
  simic: "GU",
  sultai: "UBG",
  temur: "GUR",
};

const COLOR_NAMES: Record<string, string> = {
  black: "B",
  blue: "U",
  green: "G",
  red: "R",
  white: "W",
};

const RARITY_ORDER: Record<string, number> = {
  c: 0,
  common: 0,
  u: 1,
  uncommon: 1,
  r: 2,
  rare: 2,
  m: 3,
  mythic: 3,
  special: 4,
  bonus: 5,
};

const CARD_TYPE_NAMES = [
  "artifact",
  "battle",
  "creature",
  "enchantment",
  "instant",
  "kindred",
  "land",
  "planeswalker",
  "sorcery",
  "tribal",
];
const IS_TERMS = new Set([
  "booster",
  "colorless",
  "digital",
  "etched",
  "foil",
  "full",
  "fullart",
  "funny",
  "game_changer",
  "gamechanger",
  "legendary",
  "multicolor",
  "nonfoil",
  "oversized",
  "permanent",
  "promo",
  "reprint",
  "reserved",
  "spell",
  "spotlight",
  "dfc",
  "flip",
  "meld",
  "mdfc",
  "split",
  "textless",
  "transform",
  "variation",
  ...CARD_TYPE_NAMES,
]);
const HAS_TERMS = new Set(["indicator", "watermark"]);
// A term's text up to and including its operator, e.g. "o:" or "-name=".
const FIELD_PREFIX = /^-*[a-z][a-z0-9_-]*(?:>=|<=|!=|=|>|<|:)$/i;
const POWER_TOUGHNESS_PAIR =
  /^(?:\*|-?\d+(?:\.\d+)?)\/(?:\*|-?\d+(?:\.\d+)?)$/;

function normalize(value: string) {
  return value.trim().toLocaleLowerCase();
}

function tokenize(query: string, syntaxErrors: string[]) {
  const tokens: SearchToken[] = [];
  let index = 0;

  while (index < query.length) {
    if (/\s/.test(query[index])) {
      index += 1;
      continue;
    }
    if (query[index] === "(" || query[index] === ")") {
      tokens.push({
        kind: query[index] === "(" ? "left-paren" : "right-paren",
        value: query[index],
      });
      index += 1;
      continue;
    }

    let value = "";
    let inQuotes = false;
    let inRegex = false;
    let regexEscaped = false;

    while (index < query.length) {
      const character = query[index];
      if (!inQuotes && !inRegex && (/\s/.test(character) || character === "(" || character === ")")) {
        break;
      }

      value += character;
      index += 1;

      if (inQuotes) {
        if (character === '"' && value[value.length - 2] !== "\\") {
          inQuotes = false;
        }
        continue;
      }
      if (inRegex) {
        if (regexEscaped) {
          regexEscaped = false;
        } else if (character === "\\") {
          regexEscaped = true;
        } else if (character === "/") {
          inRegex = false;
        }
        continue;
      }
      if (character === '"') {
        inQuotes = true;
      } else if (character === "/" && FIELD_PREFIX.test(value.slice(0, -1))) {
        // Only a slash right after the operator opens a regex (o:/^{T}:/);
        // values such as o:1/1 or pt:2/2 stay plain terms.
        inRegex = true;
      }
    }

    if (inQuotes) {
      syntaxErrors.push(`Unclosed quote in “${value}”.`);
    }
    if (inRegex) {
      syntaxErrors.push(`Unclosed regular expression in “${value}”.`);
    }
    if (!inQuotes && !inRegex) {
      tokens.push({ kind: "term", value });
    }
  }

  return tokens;
}

function combine(
  kind: "and" | "or",
  left: SearchExpression | undefined,
  right: SearchExpression | undefined
): SearchExpression | undefined {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }
  return { kind, left, right };
}

function parsePredicate(
  rawTerm: string,
  unsupportedTerms: string[]
): SearchExpression | undefined {
  let term = rawTerm;
  let negated = false;
  while (term.startsWith("-")) {
    negated = !negated;
    term = term.slice(1);
  }

  let field = "name";
  let operator = ":";
  let value = term;
  const comparison = term.match(/^([a-z][a-z0-9_-]*)(>=|<=|!=|=|>|<|:)(.*)$/i);
  if (comparison) {
    field = comparison[1].toLocaleLowerCase();
    operator = comparison[2];
    value = comparison[3];
  } else if (term.startsWith("!")) {
    operator = "=";
    value = term.slice(1);
  }

  if (field === "not") {
    field = "is";
    negated = !negated;
  } else {
    field = FIELD_ALIASES[field] ?? field;
  }

  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).replace(/\\"/g, '"');
  }
  if (!value || value.startsWith("/") || value.endsWith("/")) {
    unsupportedTerms.push(rawTerm);
    return;
  }

  if (
    (field === "is" && !IS_TERMS.has(normalize(value))) ||
    (field === "has" && !HAS_TERMS.has(normalize(value))) ||
    (["color", "color_identity"].includes(field) &&
      !/^\d+$/.test(value) &&
      !parseColorQuery(value))
  ) {
    unsupportedTerms.push(rawTerm);
    return;
  }

  const supportedFields = new Set([
    "artist",
    "border",
    "banned",
    "color",
    "color_identity",
    "collector_number",
    "edhrec_rank",
    "flavor_text",
    "format",
    "frame",
    "games",
    "has",
    "in",
    "is",
    "keywords",
    "language",
    "loyalty",
    "mana_cost",
    "mana_value",
    "name",
    "oracle_text",
    "power",
    "power_toughness",
    "price_eur",
    "price_usd",
    "produced_mana",
    "rarity",
    "released_at",
    "restricted",
    "security_stamp",
    "set",
    "toughness",
    "type",
    "year",
  ]);
  if (!supportedFields.has(field)) {
    unsupportedTerms.push(rawTerm);
    return;
  }

  const numericFields = new Set([
    "collector_number",
    "edhrec_rank",
    "loyalty",
    "mana_value",
    "power",
    "power_toughness",
    "price_eur",
    "price_usd",
    "toughness",
    "year",
  ]);
  const textOperators = new Set([":", "="]);
  const numericOperators = new Set([":", "=", "!=", ">", "<", ">=", "<="]);
  const rangeFields = new Set([
    ...numericFields,
    "color",
    "color_identity",
    "rarity",
    "released_at",
  ]);
  if (
    (!rangeFields.has(field) && !textOperators.has(operator)) ||
    (numericFields.has(field) && !numericOperators.has(operator))
  ) {
    unsupportedTerms.push(rawTerm);
    return;
  }
  if (
    numericFields.has(field) &&
    field !== "power_toughness" &&
    operator !== ":" &&
    !Number.isFinite(Number(value))
  ) {
    unsupportedTerms.push(rawTerm);
    return;
  }
  if (
    field === "released_at" &&
    !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)
  ) {
    unsupportedTerms.push(rawTerm);
    return;
  }
  // pt accepts Scryfall's total (pt>=10) or a power/toughness pair (pt:2/2).
  if (
    field === "power_toughness" &&
    !Number.isFinite(Number(value)) &&
    !POWER_TOUGHNESS_PAIR.test(value)
  ) {
    unsupportedTerms.push(rawTerm);
    return;
  }
  if (field === "rarity" && RARITY_ORDER[normalize(value)] === undefined) {
    unsupportedTerms.push(rawTerm);
    return;
  }

  const expression: SearchExpression = {
    kind: "predicate",
    predicate: { field, operator, value, negated },
  };
  return expression;
}

function buildExpression(
  tokens: SearchToken[],
  unsupportedTerms: string[],
  syntaxErrors: string[]
) {
  let index = 0;

  function parsePrimary(): SearchExpression | undefined {
    const token = tokens[index];
    if (!token) {
      return;
    }
    if (token.kind === "left-paren") {
      index += 1;
      const expression = parseOr();
      if (tokens[index]?.kind === "right-paren") {
        index += 1;
      } else {
        syntaxErrors.push("A closing parenthesis is missing.");
      }
      return expression;
    }
    if (token.kind === "right-paren") {
      syntaxErrors.push("There is an unexpected closing parenthesis.");
      index += 1;
      return;
    }
    if (/^(or|and)$/i.test(token.value)) {
      syntaxErrors.push(`Unexpected “${token.value}” operator.`);
      index += 1;
      return;
    }
    index += 1;
    return parsePredicate(token.value, unsupportedTerms);
  }

  function parseUnary(): SearchExpression | undefined {
    const token = tokens[index];
    if (token?.kind === "term" && /^(or|and)$/i.test(token.value)) {
      return parsePrimary();
    }
    const negation = token?.kind === "term" && token.value === "-";
    if (negation) {
      index += 1;
      const expression = parseUnary();
      return expression ? { kind: "not", expression } : undefined;
    }
    return parsePrimary();
  }

  function parseAnd(): SearchExpression | undefined {
    let expression = parseUnary();
    while (index < tokens.length && tokens[index].kind !== "right-paren") {
      if (tokens[index].kind === "term" && /^or$/i.test(tokens[index].value)) {
        break;
      }
      if (tokens[index].kind === "term" && /^and$/i.test(tokens[index].value)) {
        index += 1;
        if (index >= tokens.length || tokens[index].kind === "right-paren") {
          syntaxErrors.push("An expression is missing after “and”.");
          break;
        }
      }
      const nextIndex = index;
      expression = combine("and", expression, parseUnary());
      if (index === nextIndex) {
        index += 1;
      }
    }
    return expression;
  }

  function parseOr(): SearchExpression | undefined {
    let expression = parseAnd();
    while (
      tokens[index]?.kind === "term" &&
      /^or$/i.test(tokens[index].value)
    ) {
      index += 1;
      if (index >= tokens.length || tokens[index].kind === "right-paren") {
        syntaxErrors.push("An expression is missing after “or”.");
        break;
      }
      expression = combine("or", expression, parseAnd());
    }
    return expression;
  }

  let expression = parseOr();
  while (index < tokens.length) {
    const previousIndex = index;
    expression = combine("and", expression, parseUnary());
    if (index === previousIndex) {
      index += 1;
    }
  }
  return expression;
}

function flattenStrings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(flattenStrings);
  }
  if (typeof value === "string" || typeof value === "number") {
    return [String(value)];
  }
  return [];
}

function textMatches(
  candidates: unknown,
  query: string,
  operator: string
) {
  const normalizedQuery = normalize(query);
  return flattenStrings(candidates).some((candidate) =>
    operator === "="
      ? normalize(candidate) === normalizedQuery
      : normalize(candidate).includes(normalizedQuery)
  );
}

function compareNumber(actual: unknown, operator: string, query: string) {
  const value = Number(actual);
  const target = Number(query);
  if (!Number.isFinite(value) || !Number.isFinite(target)) {
    return false;
  }
  switch (operator) {
    case ">":
      return value > target;
    case "<":
      return value < target;
    case ">=":
      return value >= target;
    case "<=":
      return value <= target;
    case "!=":
      return value !== target;
    default:
      return value === target;
  }
}

function compareNumbers(
  candidates: unknown,
  operator: string,
  query: string
) {
  return flattenStrings(candidates).some((candidate) =>
    compareNumber(candidate, operator, query)
  );
}

function normalizedColorSet(value: unknown) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return new Set(
    value
      .filter((color): color is string => typeof color === "string")
      .map((color) => color.toLocaleUpperCase())
      .filter((color) => color !== "C")
  );
}

function parseColorQuery(value: string) {
  const normalizedValue = normalize(value).replace(/[\s_-]/g, "");
  if (["c", "colorless"].includes(normalizedValue)) {
    return { colors: new Set<string>(), colorless: true, multicolor: false };
  }
  if (normalizedValue === "m" || normalizedValue === "multicolor") {
    return { colors: new Set<string>(), colorless: false, multicolor: true };
  }
  const nickname = COLOR_NICKNAMES[normalizedValue];
  const colorName = COLOR_NAMES[normalizedValue];
  const letters = (nickname ?? colorName ?? normalizedValue).toUpperCase();
  if (!/^[WUBRG]+$/.test(letters)) {
    return;
  }
  return {
    colors: new Set(letters.split("")),
    colorless: false,
    multicolor: false,
  };
}

function matchColor(
  card: Card,
  field: "colors" | "color_identity",
  operator: string,
  query: string
) {
  const actual = normalizedColorSet(getCardColors(card, field));
  if (!actual) {
    return false;
  }
  if (/^\d+$/.test(query)) {
    return compareNumber(actual.size, operator, query);
  }
  const selected = parseColorQuery(query);
  if (!selected) {
    return false;
  }
  if (selected.colorless) {
    return operator === "!=" ? actual.size > 0 : actual.size === 0;
  }
  if (selected.multicolor) {
    return operator === "!=" ? actual.size <= 1 : actual.size > 1;
  }

  const includesAll = [...selected.colors].every((color) => actual.has(color));
  const exact = actual.size === selected.colors.size && includesAll;
  const atMost = [...actual].every((color) => selected.colors.has(color));
  if (operator === "=") {
    return exact;
  }
  if (operator === "!=") {
    return !exact;
  }
  if (operator === ">") {
    return includesAll && actual.size > selected.colors.size;
  }
  if (operator === "<") {
    return atMost && actual.size < selected.colors.size;
  }
  if (operator === ">=") {
    return includesAll;
  }
  if (operator === "<=") {
    return atMost;
  }
  // As on Scryfall, c:rg means "at least red and green", while id:esper means
  // "fits an Esper commander deck".
  return field === "color_identity" ? atMost : includesAll;
}

function typeMatches(card: Card, query: string) {
  const queryTerms = normalize(query).split(/\s+/).filter(Boolean);
  const typeLines = [
    card.type_line ?? "",
    ...(Array.isArray(card.filter_data?.card_faces)
      ? card.filter_data.card_faces.flatMap((face) =>
          face && typeof face === "object" &&
          typeof (face as Record<string, unknown>).type_line === "string"
            ? [(face as Record<string, unknown>).type_line as string]
            : []
        )
      : []),
  ];
  return typeLines.some((typeLine) => {
    const words = typeLine
      .split(/[—\s/]+/)
      .map(normalize)
      .filter(Boolean);
    return queryTerms.every((term) =>
      words.some((word) => word.includes(term))
    );
  });
}

function getCardFaceValues(card: Card, property: string) {
  if (!Array.isArray(card.filter_data?.card_faces)) {
    return [];
  }
  return card.filter_data.card_faces.flatMap((face) => {
    if (!face || typeof face !== "object") {
      return [];
    }
    const value = (face as Record<string, unknown>)[property];
    return value === undefined || value === null ? [] : [value];
  });
}

function getPredicateValues(
  field: string,
  card: Card,
  printing: Printing
): unknown {
  switch (field) {
    case "name":
      return [card.name, ...getCardFaceValues(card, "name")];
    case "oracle_text":
      return [card.oracle_text, ...getCardFaceValues(card, "oracle_text")];
    case "in":
      return card.printings.map((item) => item.set_code);
    case "price_eur":
      return getFilterFieldValue(card, printing, getFilterField("price_eur"));
    case "price_usd":
      return printing.filter_data?.prices &&
        typeof printing.filter_data.prices === "object"
        ? (printing.filter_data.prices as Record<string, unknown>).usd
        : undefined;
    case "collector_number":
      return printing.collector_number;
    case "released_at":
      return printing.filter_data?.released_at;
    case "year":
      return printing.filter_data?.released_at
        ? String(printing.filter_data.released_at).slice(0, 4)
        : undefined;
    case "set":
      return [
        printing.set_code,
        printing.filter_data?.set,
        printing.filter_data?.set_name,
      ];
    case "border":
      return getFilterFieldValue(card, printing, getFilterField("border_color"));
    case "format":
    case "banned":
    case "restricted": {
      const legalities = card.filter_data?.legalities;
      if (!legalities || typeof legalities !== "object") {
        return undefined;
      }
      return legalities;
    }
    default: {
      const filterField = FILTER_FIELDS.find((candidate) => candidate.key === field);
      return filterField
        ? getFilterFieldValue(card, printing, filterField)
        : undefined;
    }
  }
}

function evaluatePredicate(
  predicate: SearchPredicate,
  card: Card,
  printing: Printing
) {
  const { field, operator, value } = predicate;
  let matches = false;
  if (field === "language" && normalize(value) === "any") {
    matches = true;
  } else if (field === "color" || field === "color_identity") {
    matches = matchColor(
      card,
      field === "color" ? "colors" : "color_identity",
      operator,
      value
    );
  } else if (field === "type") {
    matches = typeMatches(card, value);
  } else if (field === "is" || field === "has") {
    matches = matchIsHas(field, value, card, printing);
  } else if (
    field === "format" ||
    field === "banned" ||
    field === "restricted"
  ) {
    const legalities = card.filter_data?.legalities;
    const legality =
      legalities && typeof legalities === "object"
        ? (legalities as Record<string, unknown>)[normalize(value)]
        : undefined;
    matches =
      field === "banned"
        ? legality === "banned"
        : field === "restricted"
          ? legality === "restricted"
          : legality === "legal" || legality === "restricted";
  } else if (field === "mana_value" && ["even", "odd"].includes(normalize(value))) {
    const manaValue = Number(
      getFilterFieldValue(card, printing, getFilterField("mana_value"))
    );
    matches =
      Number.isFinite(manaValue) &&
      (normalize(value) === "even" ? manaValue % 2 === 0 : manaValue % 2 !== 0);
  } else if (field === "power_toughness") {
    const powers = flattenStrings(
      getFilterFieldValue(card, printing, getFilterField("power"))
    );
    const toughnesses = flattenStrings(
      getFilterFieldValue(card, printing, getFilterField("toughness"))
    );
    const pair = value.split("/");
    matches =
      pair.length === 2
        ? compareNumbers(powers, operator, pair[0]) &&
          compareNumbers(toughnesses, operator, pair[1])
        : powers.some(
            (power, index) =>
              index < toughnesses.length &&
              compareNumber(
                Number(power) + Number(toughnesses[index]),
                operator,
                value
              )
          );
  } else if (
    [
      "collector_number",
      "edhrec_rank",
      "loyalty",
      "mana_value",
      "power",
      "price_eur",
      "price_usd",
      "toughness",
      "year",
    ].includes(field)
  ) {
    const candidates = getPredicateValues(field, card, printing);
    matches =
      [":", "="].includes(operator) && !Number.isFinite(Number(value))
        ? textMatches(candidates, value, operator)
        : compareNumbers(candidates, operator, value);
  } else if (field === "released_at") {
    matches = flattenStrings(getPredicateValues(field, card, printing)).some(
      (date) => {
        switch (operator) {
          case ">":
            return date > value;
          case "<":
            return date < value;
          case ">=":
            return date >= value;
          case "<=":
            return date <= value;
          case "!=":
            return date !== value;
          default:
            return date === value || date.startsWith(value);
        }
      }
    );
  } else if (field === "set" || field === "in") {
    // Exact match: e:war must not match every set whose name contains "war".
    const query = normalize(value);
    matches = flattenStrings(getPredicateValues(field, card, printing)).some(
      (candidate) => normalize(candidate) === query
    );
  } else if (field === "rarity") {
    // Compared by rank for every operator, so r:c means common only.
    const actual = RARITY_ORDER[normalize(String(printing.rarity ?? ""))];
    const target = RARITY_ORDER[normalize(value)];
    matches =
      actual !== undefined &&
      target !== undefined &&
      compareNumber(actual, operator, String(target));
  } else if (field === "mana_cost") {
    const costs = flattenStrings(
      getFilterFieldValue(card, printing, getFilterField("mana_cost"))
    ).map((cost) => cost.replace(/[{}\s]/g, "").toLocaleUpperCase());
    const query = value.replace(/[{}\s]/g, "").toLocaleUpperCase();
    matches = costs.some((cost) =>
      operator === "=" ? cost === query : cost.includes(query)
    );
  } else {
    matches = textMatches(
      getPredicateValues(field, card, printing),
      value,
      operator
    );
  }

  return predicate.negated ? !matches : matches;
}

function matchIsHas(
  field: string,
  value: string,
  card: Card,
  printing: Printing
) {
  const term = normalize(value);
  if (field === "has") {
    if (term === "indicator") {
      return flattenStrings(card.filter_data?.color_indicator).length > 0;
    }
    if (term === "watermark") {
      return Boolean(printing.filter_data?.watermark);
    }
    return false;
  }
  if (term === "reserved" || term === "gamechanger" || term === "game_changer") {
    return Boolean(
      card.filter_data?.[
        term === "reserved" ? "reserved" : "game_changer"
      ]
    );
  }
  if (term === "colorless") {
    return normalizedColorSet(getCardColors(card, "colors"))?.size === 0;
  }
  if (term === "multicolor") {
    return (normalizedColorSet(getCardColors(card, "colors"))?.size ?? 0) > 1;
  }
  if (term === "legendary" || CARD_TYPE_NAMES.includes(term)) {
    return typeMatches(card, term);
  }
  if (term === "spell") {
    return typeMatches(card, "instant") || typeMatches(card, "sorcery");
  }
  if (term === "permanent") {
    return (
      Boolean(card.type_line) &&
      !typeMatches(card, "instant") &&
      !typeMatches(card, "sorcery")
    );
  }
  const layoutByTerm: Record<string, string[]> = {
    dfc: ["transform", "modal_dfc", "double_faced_token"],
    flip: ["flip"],
    mdfc: ["modal_dfc"],
    meld: ["meld"],
    split: ["split"],
    transform: ["transform"],
  };
  if (layoutByTerm[term]) {
    return layoutByTerm[term].includes(
      normalize(String(printing.filter_data?.layout ?? ""))
    );
  }
  if (term === "foil" || term === "nonfoil" || term === "etched") {
    return flattenStrings(printing.filter_data?.finishes).some(
      (finish) => normalize(finish) === term
    );
  }
  const booleanPrintingFields: Record<string, string> = {
    booster: "booster",
    digital: "digital",
    full: "full_art",
    fullart: "full_art",
    promo: "promo",
    reprint: "reprint",
    spotlight: "story_spotlight",
    textless: "textless",
    oversized: "oversized",
    variation: "variation",
  };
  const property = booleanPrintingFields[term];
  if (property) {
    return printing.filter_data?.[property] === true;
  }
  if (term === "funny") {
    return normalize(String(printing.filter_data?.set_type ?? "")) === "funny";
  }
  return false;
}

function evaluateExpression(
  expression: SearchExpression,
  card: Card,
  printing: Printing
): boolean {
  switch (expression.kind) {
    case "predicate":
      return evaluatePredicate(expression.predicate, card, printing);
    case "not":
      return !evaluateExpression(expression.expression, card, printing);
    case "and":
      return (
        evaluateExpression(expression.left, card, printing) &&
        evaluateExpression(expression.right, card, printing)
      );
    case "or":
      return (
        evaluateExpression(expression.left, card, printing) ||
        evaluateExpression(expression.right, card, printing)
      );
  }
}

export function parseScryfallSearch(query: string): QueryParseResult {
  const unsupportedTerms: string[] = [];
  const syntaxErrors: string[] = [];
  const tokens = tokenize(query, syntaxErrors);
  const expression = buildExpression(tokens, unsupportedTerms, syntaxErrors);

  return {
    matches: (card, printing) =>
      expression ? evaluateExpression(expression, card, printing) : true,
    unsupportedTerms: Array.from(new Set(unsupportedTerms)),
    syntaxErrors: Array.from(new Set(syntaxErrors)),
  };
}
