"use client";

import { useState } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import {
  addDeckEntry,
  type DeckCategoryView,
  type DeckEntryView,
} from "./actions";
import CatalogCardPicker from "./catalog-card-picker";
import { isDeckCard, ownedPrintingScryfallId } from "./deck-editor";

type DeckCardSearchProps = {
  deckId: number;
  categories: DeckCategoryView[];
  collection: Card[];
  onAdded: (entry: DeckEntryView) => void;
};

/**
 * "Add a card" on a deck page: searches the local catalog, so any card can
 * join the list, owned or not. A card you own comes in the printing you
 * have most copies of.
 */
export default function DeckCardSearch({
  deckId,
  categories,
  collection,
  onAdded,
}: DeckCardSearchProps) {
  const [categoryId, setCategoryId] = useState("");
  const category = categories.find((item) => String(item.id) === categoryId);

  async function add(result: ScryfallCard) {
    const preferred = ownedPrintingScryfallId(collection, result.oracle_id);
    // Cards without a printing in the catalog come by Oracle id.
    const card = preferred
      ? { scryfall_id: preferred }
      : result.oracle_id && result.id === result.oracle_id
        ? { oracle_id: result.oracle_id }
        : { scryfall_id: result.id };
    const entry = await addDeckEntry(deckId, {
      ...card,
      quantity: 1,
      // Without a category, it joins the card's entry wherever it is.
      ...(category ? { categories: [{ category_id: category.id, is_primary: true }] } : {}),
    });
    onAdded(entry);
  }

  return (
    <CatalogCardPicker
      id="deck-search-results"
      label="Add a card to the deck list"
      placeholder="Add a card: search the catalog..."
      collection={collection}
      filter={(result) => isDeckCard(result.type_line)}
      onPick={add}
    >
      {categories.length > 0 && (
        <label className="deck-search-category">
          <span>to</span>
          <select
            aria-label="Category for added cards"
            value={category ? categoryId : ""}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            <option value="">its category, or none</option>
            {categories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </CatalogCardPicker>
  );
}
