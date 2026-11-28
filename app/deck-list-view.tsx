"use client";

import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import {
  addDeckEntry,
  deleteDeckEntry,
  getDeck,
  updateDeckEntry,
  type DeckView,
  type Location,
} from "./actions";
import DeckCardSearch from "./deck-card-search";
import DeckExportDialog from "./deck-export-dialog";
import DeckImportDialog from "./deck-import-dialog";
import DeckPrintingDialog from "./deck-printing-dialog";
import { statusLabel, statusTitle, summarizeDeck, type DeckRow } from "./deck-view";

type DeckListViewProps = {
  deckId: number;
  /** The collection; when it changes (copies moved), the deck reloads. */
  collection: Card[];
  /** To say where copies the deck lacks are. */
  locations: Location[];
};

type Notice = { text: string; undo?: () => Promise<void> };

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** The deck list on a deck's page, and the editor for it (AP 3.1). */
export default function DeckListView({ deckId, collection, locations }: DeckListViewProps) {
  const [deck, setDeck] = useState<DeckView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<"import" | "export" | null>(null);
  const [printingRow, setPrintingRow] = useState<DeckRow | null>(null);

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
    () => (deck && deck.id === deckId ? summarizeDeck(deck, collection, locations) : null),
    [deck, deckId, collection, locations]
  );

  async function reload() {
    setDeck(await getDeck(deckId));
  }

  /** Runs a change to one row, then shows the list as it is now. */
  async function changeRow(row: DeckRow, change: () => Promise<void>) {
    setBusyIds((current) => new Set(current).add(row.id));
    setError("");
    try {
      await change();
      await reload();
    } catch (changeError) {
      setError(getErrorMessage(changeError));
    } finally {
      setBusyIds((current) => {
        const next = new Set(current);
        next.delete(row.id);
        return next;
      });
    }
  }

  function setQuantity(row: DeckRow, quantity: number) {
    void changeRow(row, async () => {
      await updateDeckEntry(deckId, row.id, { quantity });
    });
  }

  function remove(row: DeckRow) {
    void changeRow(row, async () => {
      await deleteDeckEntry(deckId, row.id);
      setNotice({
        text: `Removed ${row.quantity} ${row.card_name}.`,
        // Not in History: removing one card is put back right here.
        undo: async () => {
          await addDeckEntry(deckId, {
            ...(row.scryfall_id ? { scryfall_id: row.scryfall_id } : { oracle_id: row.oracle_id }),
            quantity: row.quantity,
            categories: row.categories,
          });
          setNotice(null);
          await reload();
        },
      });
    });
  }

  async function undoNotice(undo: () => Promise<void>) {
    try {
      await undo();
    } catch (undoError) {
      setError(getErrorMessage(undoError));
    }
  }

  const listed = deck?.entries.reduce((total, entry) => total + entry.quantity, 0) ?? 0;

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
      {summary && summary.missing > 0 && (
        <p className="deck-list-sources">
          Of the missing cards, {summary.available.toLocaleString()} are free in
          your collection, {summary.elsewhere.toLocaleString()} in other decks or
          lent out, and {summary.notOwned.toLocaleString()} not owned. Basic lands
          never count as missing.
        </p>
      )}

      {deck && (
        <div className="deck-editor-bar">
          <DeckCardSearch
            deckId={deckId}
            categories={deck.categories}
            collection={collection}
            onAdded={(entry) => {
              setNotice({ text: `Added ${entry.card_name}.` });
              reload().catch((loadError) => setError(getErrorMessage(loadError)));
            }}
          />
          <div className="deck-editor-actions">
            <button type="button" className="secondary-button" onClick={() => setDialog("import")}>
              ↑ Import list
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setDialog("export")}
              disabled={deck.entries.length === 0}
            >
              ↓ Export list
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="notice deck-notice" role="status">
          <span aria-hidden="true">✓</span>
          {notice.text}
          {notice.undo && (
            <button
              type="button"
              className="notice-undo"
              onClick={() => void undoNotice(notice.undo!)}
            >
              Undo
            </button>
          )}
          <button aria-label="Dismiss message" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}

      {!summary ? (
        !error && <p className="search-status">Loading the deck list...</p>
      ) : summary.groups.length === 0 ? (
        <p className="deck-list-empty">
          The deck list is empty. Search for cards above, or import a list from
          Archidekt, Moxfield or MTG Arena.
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
                  const busy = busyIds.has(row.id);
                  return (
                    <li key={row.id} className={busy ? "busy" : undefined}>
                      <span className="deck-row-quantity">
                        <button
                          type="button"
                          aria-label={`One ${row.card_name} less`}
                          onClick={() => setQuantity(row, row.quantity - 1)}
                          disabled={busy || row.quantity <= 1}
                        >
                          −
                        </button>
                        <span>{row.quantity}</span>
                        <button
                          type="button"
                          aria-label={`One ${row.card_name} more`}
                          onClick={() => setQuantity(row, row.quantity + 1)}
                          disabled={busy || row.quantity >= 999}
                        >
                          +
                        </button>
                      </span>
                      <span className="deck-row-name">
                        {row.card_name}
                        <button
                          type="button"
                          className="deck-row-printing"
                          title="Choose the printing"
                          onClick={() => setPrintingRow(row)}
                          disabled={busy}
                        >
                          {row.set_code
                            ? `${row.set_code.toUpperCase()} #${row.collector_number}`
                            : "printing"}
                        </button>
                      </span>
                      <span className={`deck-row-status ${row.status}`} title={statusTitle(row)}>
                        {statusLabel(row)}
                      </span>
                      <button
                        type="button"
                        className="deck-row-remove"
                        aria-label={`Remove ${row.card_name}`}
                        title="Remove from the list"
                        onClick={() => remove(row)}
                        disabled={busy}
                      >
                        ×
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {dialog === "import" && deck && (
        <DeckImportDialog
          deckId={deckId}
          deckName={deck.name}
          listed={listed}
          onClose={() => setDialog(null)}
          onImported={(message) => {
            setDialog(null);
            setNotice({ text: `${message}. You can undo it in History.` });
            reload().catch((loadError) => setError(getErrorMessage(loadError)));
          }}
        />
      )}
      {dialog === "export" && deck && (
        <DeckExportDialog deck={deck} onClose={() => setDialog(null)} />
      )}
      {printingRow && (
        <DeckPrintingDialog
          deckId={deckId}
          entry={printingRow}
          collection={collection}
          onClose={() => setPrintingRow(null)}
          onSaved={() => {
            setPrintingRow(null);
            reload().catch((loadError) => setError(getErrorMessage(loadError)));
          }}
        />
      )}
    </section>
  );
}
