"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import { useCatalogSearch } from "./components/catalog-search";

type CatalogCardPickerProps = {
  /** Unique on the page: the result list's id. */
  id: string;
  label: string;
  placeholder: string;
  /** For "2 owned" or "not owned" next to each result. */
  collection: Card[];
  /** Which results to offer, e.g. no tokens for a deck. */
  filter?: (result: ScryfallCard) => boolean;
  /** Clears the field once done; an error shows below it. */
  onPick: (result: ScryfallCard) => Promise<void>;
  /** More controls in the field's row. */
  children?: ReactNode;
};

const SHOWN = 8;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** A search field over the local catalog: type, pick a card with the mouse
 * or the arrow keys and Enter. */
export default function CatalogCardPicker({
  id,
  label,
  placeholder,
  collection,
  filter,
  onPick,
  children,
}: CatalogCardPickerProps) {
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = useCatalogSearch(query, true);
  const results = search.results.filter((result) => !filter || filter(result)).slice(0, SHOWN);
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
  const open = focused && query.trim().length >= 2;

  async function pick(result: ScryfallCard) {
    setBusy(true);
    setError("");
    try {
      await onPick(result);
      setQuery("");
      setHighlighted(0);
    } catch (pickError) {
      setError(getErrorMessage(pickError));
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
        void pick(result);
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
            aria-label={label}
            aria-expanded={open}
            aria-controls={id}
            aria-activedescendant={open && results.length > 0 ? `${id}-${highlighted}` : undefined}
            autoComplete="off"
            placeholder={placeholder}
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
        {children}
      </div>
      {open && (
        <ul id={id} className="deck-search-results" role="listbox">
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
                  id={`${id}-${index}`}
                  role="option"
                  aria-selected={index === highlighted}
                  className={index === highlighted ? "highlighted" : undefined}
                  // Keeps the focus in the field, so that typing goes on.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlighted(index)}
                  onClick={() => !busy && void pick(result)}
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
