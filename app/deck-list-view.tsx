"use client";

import { APP_LOCALE } from "./locale";
import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import {
  addDeckCategories,
  addDeckEntry,
  deleteDeckEntry,
  getDeck,
  updateDeckEntry,
  type DeckView,
  type Location,
} from "./actions";
import DeckBuildDialog from "./deck-build-dialog";
import DeckCardSearch from "./deck-card-search";
import DeckCheck from "./deck-check";
import DeckCategoriesDialog from "./deck-categories-dialog";
import { moveToCategory, templateFor } from "./deck-categories";
import DeckEntryDialog from "./deck-entry-dialog";
import { deckTextByCategory } from "./deck-export";
import DeckExportDialog from "./deck-export-dialog";
import { checkFormat, rulesFor } from "./deck-format";
import DeckGroups, { type DeckLayout } from "./deck-groups";
import DeckImportDialog from "./deck-import-dialog";
import DeckPrintDialog from "./deck-print-dialog";
import { deckStats, formatEuro } from "./deck-stats";
import DeckStatsView from "./deck-stats-view";
import DeckTakeApartDialog from "./deck-take-apart-dialog";
import { summarizeDeck, type DeckRow } from "./deck-view";

type DeckListViewProps = {
  deckId: number;
  /** The collection; when it changes (copies moved), the deck reloads. */
  collection: Card[];
  /** To say where copies the deck lacks are. */
  locations: Location[];
  /** Reloads the collection after building moved copies. */
  onCopiesMoved: () => Promise<unknown>;
  /** The list changed: the side menu's deck status may have. */
  onListChanged: () => void;
};

type View = DeckLayout | "text" | "stats";
type Notice = { text: string; undo?: () => Promise<void> };

const VIEWS: { value: View; label: string }[] = [
  { value: "stacks", label: "Stacks" },
  { value: "list", label: "List" },
  { value: "text", label: "Text" },
  { value: "stats", label: "Statistics" },
];
// Per browser, like other display choices.
const viewKey = "vexing-bauble:deck-view";

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** ": 2 proxies (≈ 30,00 € as real cards), 1 card you do not own (≈ 5,00 €)." */
function ownershipDetails({ ownership, price }: ReturnType<typeof deckStats>) {
  const parts = [];
  if (ownership.proxies > 0) {
    parts.push(
      `${ownership.proxies.toLocaleString(APP_LOCALE)} ${ownership.proxies === 1 ? "proxy" : "proxies"} (≈ ${formatEuro(
        price.proxies
      )} as real cards)`
    );
  }
  if (ownership.notOwned > 0) {
    parts.push(
      `${ownership.notOwned.toLocaleString(APP_LOCALE)} ${
        ownership.notOwned === 1 ? "card" : "cards"
      } you do not own (≈ ${formatEuro(price.notOwned)})`
    );
  }
  return parts.length > 0 ? `: ${parts.join(", ")}.` : ".";
}

/** The deck list on a deck's page, and the editor for it (AP 3.1, 3.2). */
export default function DeckListView({
  deckId,
  collection,
  locations,
  onCopiesMoved,
  onListChanged,
}: DeckListViewProps) {
  const [deck, setDeck] = useState<DeckView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyIds, setBusyIds] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<
    "import" | "export" | "categories" | "build" | "take-apart" | "print" | null
  >(null);
  const [openRow, setOpenRow] = useState<DeckRow | null>(null);
  const [view, setView] = useState<View>("stacks");

  // Read after mounting: the server cannot know the choice.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(viewKey);
    } catch {
      // Storage blocked: stay with the default.
    }
    if (VIEWS.some((item) => item.value === saved)) {
      queueMicrotask(() => setView(saved as View));
    }
  }, []);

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
    () =>
      deck && deck.id === deckId
        ? summarizeDeck(deck, collection, locations, { keepEmpty: true })
        : null,
    [deck, deckId, collection, locations]
  );
  const stats = useMemo(
    () => (summary && deck ? deckStats(summary, deck.categories) : null),
    [summary, deck]
  );
  const rules = rulesFor(deck?.format);
  const issues = useMemo(
    () => (deck && rules ? checkFormat(deck, rules) : []),
    [deck, rules]
  );

  function chooseView(next: View) {
    setView(next);
    try {
      window.localStorage.setItem(viewKey, next);
    } catch {
      // Not remembered; it still switches.
    }
  }

  /** After a change to the list (every change calls it). */
  async function reload() {
    setDeck(await getDeck(deckId));
    onListChanged();
  }

  function reloadInBackground() {
    reload().catch((loadError) => setError(getErrorMessage(loadError)));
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

  function move(row: DeckRow, categoryId: number | null) {
    void changeRow(row, async () => {
      await updateDeckEntry(deckId, row.id, {
        categories: moveToCategory(row.categories, categoryId),
      });
    });
  }

  function remove(row: DeckRow) {
    setOpenRow(null);
    void changeRow(row, async () => {
      await deleteDeckEntry(deckId, row.id);
      // Once only, however fast the clicks come.
      let undone = false;
      setNotice({
        text: `Removed ${row.quantity} ${row.card_name}.`,
        // Not in History: removing one card is put back right here.
        undo: async () => {
          if (undone) {
            return;
          }
          undone = true;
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
    // Gone before the request, so that a second click cannot undo twice.
    setNotice(null);
    try {
      await undo();
    } catch (undoError) {
      setError(getErrorMessage(undoError));
    }
  }

  async function startWithTemplate() {
    if (!deck) {
      return;
    }
    const template = templateFor(deck.format);
    try {
      await addDeckCategories(deckId, template.categories);
      setNotice({ text: `Added the ${template.label} categories.` });
      await reload();
    } catch (templateError) {
      setError(getErrorMessage(templateError));
    }
  }

  const listed = deck?.entries.reduce((total, entry) => total + entry.quantity, 0) ?? 0;
  const template = templateFor(deck?.format);
  const hasCards = (summary?.groups.some((group) => group.rows.length > 0) ?? false);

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
              <strong>{summary.listed.toLocaleString(APP_LOCALE)}</strong> in the list
            </span>
            <span>
              <strong>{summary.copiesInDeck.toLocaleString(APP_LOCALE)}</strong> in the deck
            </span>
            <span className={summary.missing > 0 ? "deck-missing" : undefined}>
              <strong>{summary.missing.toLocaleString(APP_LOCALE)}</strong> missing
            </span>
          </p>
        )}
      </div>
      {summary && stats && summary.listed > 0 && (
        <p className="deck-list-sources">
          <strong>{Math.round(stats.ownership.share * 100)} % owned</strong>
          {ownershipDetails(stats)}
          {summary.missing > 0 &&
            ` Of the ${summary.missing.toLocaleString(APP_LOCALE)} not in the deck yet, ${summary.available.toLocaleString(APP_LOCALE)} ${
              summary.available === 1 ? "is" : "are"
            } free in your collection and ${summary.elsewhere.toLocaleString(APP_LOCALE)} in other decks or lent out.`}{" "}
          Basic lands always count as owned.
        </p>
      )}
      {deck && summary && summary.listed > 0 && (
        <DeckCheck format={deck.format} rules={rules} issues={issues} />
      )}

      {deck && (
        <div className="deck-editor-bar">
          <DeckCardSearch
            deckId={deckId}
            categories={deck.categories}
            collection={collection}
            onAdded={(entry) => {
              setNotice({ text: `Added ${entry.card_name}.` });
              reloadInBackground();
            }}
          />
          <div className="deck-editor-actions">
            <button
              type="button"
              className={summary && summary.missing > 0 ? "primary-button" : "secondary-button"}
              onClick={() => setDialog("build")}
              disabled={!summary || summary.listed === 0}
              title="Gather the cards the deck lacks and put them in"
            >
              Build deck
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setDialog("take-apart")}
              disabled={!summary || summary.copiesInDeck === 0}
              title="Put the deck's copies back where they came from"
            >
              Take apart
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setDialog("print")}
              disabled={!summary || summary.listed === 0}
              title="Print proxies of the cards the deck lacks"
            >
              Print proxies
            </button>
            <button type="button" className="secondary-button" onClick={() => setDialog("categories")}>
              Categories
            </button>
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

      {deck && (
        <div className="deck-view-bar">
          <div className="deck-view-switch" role="group" aria-label="View">
            {VIEWS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={view === item.value}
                onClick={() => chooseView(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {view === "stacks" && hasCards && (
            <p className="deck-stack-legend">
              <span className="in-deck">in the deck</span>
              <span className="available">free in your collection</span>
              <span className="elsewhere">in another deck or lent</span>
              <span className="missing">not owned</span>
            </p>
          )}
          {(view === "stacks" || view === "list") && hasCards && (
            <p className="deck-view-hint">Drag cards to another category; click one to edit it.</p>
          )}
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

      {!summary || !deck ? (
        !error && <p className="search-status">Loading the deck list...</p>
      ) : !hasCards && deck.categories.length === 0 ? (
        <div className="deck-list-empty">
          <p>
            The deck list is empty. Search for cards above, or import a list
            from Archidekt, Moxfield or MTG Arena.
          </p>
          <button type="button" className="secondary-button" onClick={() => void startWithTemplate()}>
            Start with the {template.label} categories
          </button>
        </div>
      ) : view === "text" ? (
        <pre className="deck-text-view">{deckTextByCategory(deck) || "No cards yet."}</pre>
      ) : view === "stats" ? (
        stats && <DeckStatsView stats={stats} />
      ) : (
        <DeckGroups
          layout={view}
          groups={summary.groups}
          busyIds={busyIds}
          onQuantity={setQuantity}
          onRemove={remove}
          onOpen={setOpenRow}
          onMove={move}
        />
      )}

      {dialog === "import" && deck && (
        <DeckImportDialog
          deckId={deckId}
          deckName={deck.name}
          commander={rules?.commander ?? false}
          listed={listed}
          onClose={() => setDialog(null)}
          onImported={(message) => {
            setDialog(null);
            setNotice({ text: `${message}. You can undo it in History.` });
            reloadInBackground();
          }}
        />
      )}
      {dialog === "export" && deck && (
        <DeckExportDialog deck={deck} onClose={() => setDialog(null)} />
      )}
      {dialog === "take-apart" && deck && (
        <DeckTakeApartDialog
          deck={deck}
          collection={collection}
          locations={locations}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setNotice({ text: `${message}. You can undo it in History.` });
            onCopiesMoved().catch((loadError) => setError(getErrorMessage(loadError)));
          }}
        />
      )}
      {dialog === "build" && deck && (
        <DeckBuildDialog
          deck={deck}
          collection={collection}
          locations={locations}
          onClose={() => setDialog(null)}
          onBuilt={(message) => {
            setDialog(null);
            setNotice({ text: `${message}. You can undo it in History.` });
            onCopiesMoved().catch((loadError) => setError(getErrorMessage(loadError)));
          }}
        />
      )}
      {dialog === "print" && deck && summary && (
        <DeckPrintDialog deck={deck} summary={summary} onClose={() => setDialog(null)} />
      )}
      {dialog === "categories" && deck && (
        <DeckCategoriesDialog
          deck={deck}
          onClose={() => setDialog(null)}
          onChanged={reload}
          onDeleted={(message) => setNotice({ text: message })}
        />
      )}
      {openRow && deck && (
        <DeckEntryDialog
          deckId={deckId}
          row={openRow}
          categories={deck.categories}
          collection={collection}
          onClose={() => setOpenRow(null)}
          onSaved={() => {
            setOpenRow(null);
            reloadInBackground();
          }}
          onRemove={remove}
        />
      )}
    </section>
  );
}
