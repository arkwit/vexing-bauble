// Deck categories (AP 3.2): templates per format, and how an entry's
// categories change when a card is moved or its categories are edited.
import type { DeckCategoryView } from "./actions";

export interface EntryCategory {
  category_id: number;
  is_primary: boolean;
}

export interface TemplateCategory {
  name: string;
  counts_in_deck: boolean;
  counts_in_price: boolean;
}

export interface CategoryTemplate {
  key: "commander" | "constructed";
  label: string;
  categories: TemplateCategory[];
}

const counts = (name: string): TemplateCategory => ({
  name,
  counts_in_deck: true,
  counts_in_price: true,
});

/** Sideboard and Maybeboard count towards neither deck nor price, as in
 * Archidekt; a constructed sideboard is bought along, so it counts in price. */
export const CATEGORY_TEMPLATES: CategoryTemplate[] = [
  {
    key: "commander",
    label: "Commander",
    categories: [
      counts("Commander"),
      counts("Ramp"),
      counts("Draw"),
      counts("Removal"),
      counts("Board Wipes"),
      counts("Lands"),
      { name: "Sideboard", counts_in_deck: false, counts_in_price: false },
      { name: "Maybeboard", counts_in_deck: false, counts_in_price: false },
    ],
  },
  {
    key: "constructed",
    label: "60-card constructed",
    categories: [
      counts("Creatures"),
      counts("Spells"),
      counts("Lands"),
      { name: "Sideboard", counts_in_deck: false, counts_in_price: true },
      { name: "Maybeboard", counts_in_deck: false, counts_in_price: false },
    ],
  },
];

/** The template for a deck's format: Commander's for Commander and its
 * relatives, otherwise the one for 60-card decks. */
export function templateFor(format: string | null | undefined) {
  const commanderLike = /commander|edh|brawl|oathbreaker/i.test(format ?? "");
  return CATEGORY_TEMPLATES[commanderLike ? 0 : 1];
}

/** The categories a template would add to a deck (those it lacks). */
export function missingFromTemplate(template: CategoryTemplate, existing: DeckCategoryView[]) {
  const names = new Set(existing.map((category) => category.name.toLocaleLowerCase()));
  return template.categories.filter((category) => !names.has(category.name.toLocaleLowerCase()));
}

/** An entry's categories after moving it to `target` (null: uncategorized,
 * which drops them all): the target replaces its main category, the others
 * stay as extra ones. */
export function moveToCategory(categories: EntryCategory[], target: number | null): EntryCategory[] {
  if (target === null) {
    return [];
  }
  return [
    { category_id: target, is_primary: true },
    ...categories
      .filter((item) => !item.is_primary && item.category_id !== target)
      .map((item) => ({ category_id: item.category_id, is_primary: false })),
  ];
}

/** Adds `categoryId` as an extra category, or removes it; removing the main
 * one makes the next the main one. */
export function toggleCategory(categories: EntryCategory[], categoryId: number): EntryCategory[] {
  if (categories.some((item) => item.category_id === categoryId)) {
    const rest = categories.filter((item) => item.category_id !== categoryId);
    return rest.map((item, index) => ({
      category_id: item.category_id,
      is_primary: rest.some((other) => other.is_primary) ? item.is_primary : index === 0,
    }));
  }
  return [...categories, { category_id: categoryId, is_primary: categories.length === 0 }];
}

/** Makes `categoryId` the main category (adding it if the entry lacks it). */
export function makePrimary(categories: EntryCategory[], categoryId: number): EntryCategory[] {
  return [
    { category_id: categoryId, is_primary: true },
    ...categories
      .filter((item) => item.category_id !== categoryId)
      .map((item) => ({ category_id: item.category_id, is_primary: false })),
  ];
}

/** The deck's category ids in order, with `categoryId` one step up (-1) or
 * down (1); for PUT /decks/{id}/categories/order. */
export function moveCategory(categories: DeckCategoryView[], categoryId: number, step: -1 | 1) {
  const ids = [...categories]
    .sort((left, right) => left.position - right.position || left.id - right.id)
    .map((category) => category.id);
  const index = ids.indexOf(categoryId);
  const target = index + step;
  if (index < 0 || target < 0 || target >= ids.length) {
    return ids;
  }
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}

/** Same categories, same main one? (Order of the extra ones aside.) */
export function sameCategories(left: EntryCategory[], right: EntryCategory[]) {
  const key = (items: EntryCategory[]) =>
    items
      .map((item) => `${item.category_id}${item.is_primary ? "*" : ""}`)
      .sort()
      .join(",");
  return key(left) === key(right);
}
