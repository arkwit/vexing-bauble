"use client";

import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { getDeck, type DeckView } from "./actions";
import { summarizeDeck } from "./deck-view";

type DeckListViewProps = {
  deckId: number;
  /** The collection; when it changes (copies moved), the deck reloads. */
  collection: Card[];
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

export default function DeckListView({ deckId, collection }: DeckListViewProps) {
  const [deck, setDeck] = useState<DeckView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getDeck(deckId).then(
      (result) => {
        if (active) {
          setDeck(result);
          setError("");
        }
      },
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [deckId, collection]);

  const summary = useMemo(
    () => (deck && deck.id === deckId ? summarizeDeck(deck, collection) : null),
    [deck, deckId, collection]
  );

  return (
    <section className="deck-list-section" aria-labelledby="deck-page-list-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">
            {deck?.format ? `${deck.format.toUpperCase()} DECK` : "DECK"}
          </p>
          <h2 id="deck-page-list-title">Deck list</h2>
        </div>
        {summary && (
          <p className="deck-list-totals">
            <span>
              <strong>{summary.listed.toLocaleString()}</strong> in the list
            </span>
            <span>
              <strong>{summary.copiesInDeck.toLocaleString()}</strong> in the deck
            </span>
            <span className={summary.missing > 0 ? "deck-missing" : undefined}>
              <strong>{summary.missing.toLocaleString()}</strong> missing
            </span>
          </p>
        )}
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {!summary ? (
        !error && <p className="search-status">Loading the deck list...</p>
      ) : summary.groups.length === 0 ? (
        <p className="deck-list-empty">
          The deck list is empty. Adding cards comes with the deck editor; a
          location turned into a deck brings its cards along.
        </p>
      ) : (
        <div className="deck-list-groups">
          {summary.groups.map((group) => (
            <section
              className={`deck-list-group${group.countsInDeck ? "" : " not-counted"}`}
              key={group.key}
              aria-label={group.name}
            >
              <h3>
                {group.name} <span>{group.quantity.toLocaleString()}</span>
              </h3>
              <ul>
                {group.rows.map((row) => {
                  const complete = row.isBasic || row.inDeck >= row.quantity;
                  return (
                    <li key={row.id}>
                      <span className="deck-row-quantity">{row.quantity}</span>
                      <span className="deck-row-name">
                        {row.card_name}
                        {row.set_code && (
                          <small>
                            {row.set_code.toUpperCase()} #{row.collector_number}
                          </small>
                        )}
                      </span>
                      <span
                        className={`deck-row-status${complete ? " complete" : ""}`}
                        title={
                          row.isBasic
                            ? "Basic lands are always available."
                            : `${plural(row.inDeck, "copy", "copies")} of ${row.quantity} in the deck`
                        }
                      >
                        {row.isBasic
                          ? row.inDeck > 0
                            ? `${row.inDeck} in deck`
                            : "basic"
                          : `${row.inDeck}/${row.quantity}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
