"use client";

import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import {
  addDeckEntry,
  type DeckCategoryView,
  type DeckEntryView,
} from "./actions";
import { useCatalogSearch } from "./components/catalog-search";
import { isDeckCard, ownedPrintingScryfallId } from "./deck-editor";

type DeckCardSearchProps = {
  deckId: number;
  categories: DeckCategoryView[];
  collection: Card[];
  onAdded: (entry: DeckEntryView) => void;
};

const SHOWN = 8;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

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
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = useCatalogSearch(query, true);
  const results = search.results.filter((result) => isDeckCard(result.type_line)).slice(0, SHOWN);
  const owned = useMemo(
    () =>
      new Map(
        collection.map((card) => [
          card.oracle_id,
          card.printings.reduce((total, printing) => total + printing.copies.length, 0),
        ])
      ),
    [collection]
  );
  const category = categories.find((item) => String(item.id) === categoryId);
  const open = focused && query.trim().length >= 2;

  async function add(result: ScryfallCard) {
    setBusy(true);
    setError("");
    try {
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
      setQuery("");
      setHighlighted(0);
      onAdded(entry);
    } catch (addError) {
      setError(getErrorMessage(addError));
    } finally {
      setBusy(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length > 0) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlighted((current) => (current + step + results.length) % results.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const result = results[Math.min(highlighted, results.length - 1)];
      if (result && !busy) {
        void add(result);
      }
    } else if (event.key === "Escape") {
      setQuery("");
    }
  }

  return (
    <div className="deck-search">
      <div className="deck-search-row">
        <label className="search-field deck-search-field">
          <span aria-hidden="true" className="search-icon">
            ⌕
          </span>
          <input
            role="combobox"
            aria-label="Add a card to the deck list"
            aria-expanded={open}
            aria-controls="deck-search-results"
            aria-activedescendant={
              open && results.length > 0 ? `deck-search-${highlighted}` : undefined
            }
            autoComplete="off"
            placeholder="Add a card: search the catalog..."
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlighted(0);
              setError("");
            }}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          />
        </label>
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
      </div>
      {open && (
        <ul id="deck-search-results" className="deck-search-results" role="listbox">
          {search.error ? (
            <li className="deck-search-status error">{search.error}</li>
          ) : results.length === 0 ? (
            <li className="deck-search-status">
              {search.searching ? "Searching..." : `No card matches “${query.trim()}”.`}
            </li>
          ) : (
            results.map((result, index) => {
              const copies = owned.get(result.oracle_id ?? "") ?? 0;
              return (
                <li
                  key={result.oracle_id ?? result.id}
                  id={`deck-search-${index}`}
                  role="option"
                  aria-selected={index === highlighted}
                  className={index === highlighted ? "highlighted" : undefined}
                  // Keeps the focus in the field, so that typing goes on.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => !busy && void add(result)}
                >
                  <span>
                    <strong>{result.name}</strong>
                    {result.type_line && <small>{result.type_line}</small>}
                  </span>
                  <small>{copies > 0 ? `${copies} owned` : "not owned"}</small>
                </li>
              );
            })
          )}
        </ul>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
