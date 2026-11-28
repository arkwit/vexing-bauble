import assert from "node:assert/strict";
import { test } from "node:test";

import type { DeckCategoryView } from "./actions";
import {
  makePrimary,
  missingFromTemplate,
  moveCategory,
  moveToCategory,
  sameCategories,
  templateFor,
  toggleCategory,
} from "./deck-categories";

const main = (id: number) => ({ category_id: id, is_primary: true });
const extra = (id: number) => ({ category_id: id, is_primary: false });

function category(id: number, name: string, position: number): DeckCategoryView {
  return { id, name, position, counts_in_deck: true, counts_in_price: true };
}

test("Commander decks get Commander's template, others the 60-card one", () => {
  assert.equal(templateFor("commander").key, "commander");
  assert.equal(templateFor("Brawl").key, "commander");
  assert.equal(templateFor("modern").key, "constructed");
  assert.equal(templateFor(null).key, "constructed");

  const commander = templateFor("EDH");
  assert.deepEqual(
    commander.categories.filter((item) => !item.counts_in_deck).map((item) => item.name),
    ["Sideboard", "Maybeboard"]
  );
  assert.deepEqual(
    missingFromTemplate(commander, [category(1, "ramp", 0), category(2, "Lands", 1)]).map(
      (item) => item.name
    ),
    ["Commander", "Draw", "Removal", "Board Wipes", "Sideboard", "Maybeboard"]
  );
});

test("moving a card replaces its main category and keeps the extra ones", () => {
  assert.deepEqual(moveToCategory([main(1), extra(2)], 3), [main(3), extra(2)]);
  // Onto one of its extra categories: that one becomes the main one.
  assert.deepEqual(moveToCategory([main(1), extra(2)], 2), [main(2)]);
  assert.deepEqual(moveToCategory([], 3), [main(3)]);
  assert.deepEqual(moveToCategory([main(1), extra(2)], null), []);
});

test("categories are added, removed and made main one by one", () => {
  assert.deepEqual(toggleCategory([], 1), [main(1)]);
  assert.deepEqual(toggleCategory([main(1)], 2), [main(1), extra(2)]);
  assert.deepEqual(toggleCategory([main(1), extra(2), extra(3)], 1), [main(2), extra(3)]);
  assert.deepEqual(toggleCategory([main(1), extra(2)], 2), [main(1)]);
  assert.deepEqual(makePrimary([main(1), extra(2)], 2), [main(2), extra(1)]);
  assert.deepEqual(makePrimary([main(1)], 4), [main(4), extra(1)]);
  assert.equal(sameCategories([main(1), extra(2), extra(3)], [extra(3), main(1), extra(2)]), true);
  assert.equal(sameCategories([main(1), extra(2)], [main(2), extra(1)]), false);
});

test("a category moves one step in the deck order, not past the ends", () => {
  const categories = [category(7, "Ramp", 1), category(5, "Commander", 0), category(9, "Lands", 2)];

  assert.deepEqual(moveCategory(categories, 9, -1), [5, 9, 7]);
  assert.deepEqual(moveCategory(categories, 5, 1), [7, 5, 9]);
  assert.deepEqual(moveCategory(categories, 5, -1), [5, 7, 9]);
  assert.deepEqual(moveCategory(categories, 9, 1), [5, 7, 9]);
});
