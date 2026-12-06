"use client";

import { APP_LOCALE } from "./locale";
import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { sellCopies, updateManyOwnedCopies, type DeckNeed, type Location } from "./actions";
import { store, useStored } from "./browser-store";
import { CardImage, CardPlaceholder } from "./components/card-image";
import { formatEuro } from "./deck-stats";
import { saveFile } from "./save-file";
import {
  cardmarketUrl,
  localDay,
  tradeCsv,
  tradeList,
  tradeText,
  withoutCardmarketId,
  type TradeRow,
} from "./trade-list";

const KEEP_KEY = "vexing-bauble:trade-keep";
const PAGE = 100;

type TradeViewProps = {
  collection: Card[];
  locations: Location[];
  /** What every deck's list needs; null while loading. */
  needs: DeckNeed[] | null;
  needsError: string;
  onRetry: () => void;
  /** Reloads copies after a sale or a mark. */
  onCopiesChanged: () => Promise<unknown>;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const copies = (count: number) => `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "copy" : "copies"}`;

function why(row: TradeRow) {
  if (row.reason === "marked") {
    return row.needed >= row.owned && row.needed > 0
      ? "Marked by you, though your decks list all your copies"
      : "Marked by you";
  }
  return row.needed > 0
    ? `You have ${row.owned}; your decks list ${row.needed}`
    : `You have ${row.owned}; no deck lists it`;
}

/** Copies to trade or sell (AP 6.3): marked ones, and what no deck list
 * needs beyond what you keep. */
export default function TradeView({
  collection,
  locations,
  needs,
  needsError,
  onRetry,
  onCopiesChanged,
}: TradeViewProps) {
  const storedKeep = useStored(KEEP_KEY);
  const keep = Math.max(0, Math.min(99, Number.parseInt(storedKeep ?? "0", 10) || 0));
  const [query, setQuery] = useState("");
  const [minimum, setMinimum] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const rows = useMemo(
    () => (needs ? tradeList(collection, locations, needs, keep) : []),
    [collection, locations, needs, keep]
  );
  const minimumValue = Number(minimum.replace(",", "."));
  const filtered = rows.filter(
    (row) =>
      (!query.trim() || row.card.name.toLowerCase().includes(query.trim().toLowerCase())) &&
      (!minimum.trim() || !Number.isFinite(minimumValue) || (row.price ?? 0) >= minimumValue)
  );
  const value = filtered.reduce((total, row) => total + (row.price ?? 0), 0);
  const marked = filtered.filter((row) => row.reason === "marked").length;
  const unmatched = withoutCardmarketId(filtered);

  if (needsError) {
    return (
      <div className="inline-error" role="alert">
        <p>The decks&apos; lists could not be loaded, so what they need is unknown: {needsError}</p>
        <button type="button" className="secondary-button" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  if (!needs) {
    return <p className="search-status">Loading what your decks need...</p>;
  }

  async function act(row: TradeRow, action: () => Promise<string>) {
    setBusyId(row.copy.id);
    setError("");
    try {
      setNotice(await action());
      await onCopiesChanged();
    } catch (actionError) {
      setError(getErrorMessage(actionError));
    } finally {
      setBusyId(null);
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(tradeText(filtered));
      setNotice(`Copied ${copies(filtered.length)} as a list.`);
    } catch {
      setError("The browser did not allow copying.");
    }
  }

  function downloadCsv() {
    saveFile(
      new Blob([tradeCsv(filtered)], { type: "text/csv;charset=utf-8" }),
      `trade-list-tcg-powertools-${localDay(new Date())}.csv`
    );
  }

  return (
    <section className="trade-view" aria-label="Trade list">
      <div className="trade-controls">
        <label className="trade-keep">
          <span>Keep</span>
          <input
            type="number"
            min={0}
            max={99}
            value={keep}
            onChange={(event) => store(KEEP_KEY, String(Math.max(0, event.target.valueAsNumber || 0)))}
            aria-describedby="trade-keep-note"
          />
          <span>of each card</span>
        </label>
        <label className="search-field trade-search">
          <span aria-hidden="true" className="search-icon">
            ⌕
          </span>
          <input
            type="search"
            aria-label="Search the trade list"
            placeholder="Search cards"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setShown(PAGE);
            }}
          />
        </label>
        <label className="trade-minimum">
          <span>Worth at least</span>
          <input
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            value={minimum}
            onChange={(event) => {
              setMinimum(event.target.value);
              setShown(PAGE);
            }}
          />
          <span>€</span>
        </label>
      </div>
      <p className="deck-chart-note" id="trade-keep-note">
        On the list: copies you marked for trade, and free copies (in storage or unassigned)
        beyond what your deck lists need
        {keep > 0 ? ` and the ${keep} you keep of each card` : ""}, the most valuable first.
        What a deck needs is what Build deck gathers, the maybeboard aside. Basic lands are
        never surplus; proxies never trade.
      </p>

      <div className="deck-stat-tiles">
        <div className="deck-stat-tile">
          <span className="deck-stat-label">To trade or sell</span>
          <strong className="deck-stat-value">{filtered.length.toLocaleString(APP_LOCALE)}</strong>
          <small>{marked > 0 ? `${copies(marked)} marked by you.` : "None marked by you."}</small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Market value</span>
          <strong className="deck-stat-value">{formatEuro(value)}</strong>
          <small>Today&apos;s prices of these copies in their finish.</small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Export</span>
          <div className="trade-export">
            <button type="button" className="secondary-button" onClick={() => void copyText()} disabled={filtered.length === 0}>
              Copy as a list
            </button>
            <button type="button" className="secondary-button" onClick={downloadCsv} disabled={filtered.length === 0}>
              CSV for TCG PowerTools
            </button>
          </div>
          <small>
            The list as shown: as text for a shop or Moxfield, or as a file to import in TCG
            PowerTools and list on Cardmarket.
            {unmatched > 0 &&
              ` ${copies(unmatched)} without a Cardmarket ID: PowerTools may not find ${unmatched === 1 ? "it" : "them"}.`}
          </small>
        </div>
      </div>

      <p className="search-status" role="status">
        {notice}
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}

      {filtered.length === 0 ? (
        <p className="deck-list-empty">
          {rows.length === 0
            ? "Nothing to trade: your decks need every copy you have beyond what you keep."
            : "No copy on the list matches."}
        </p>
      ) : (
        <ul className="trade-rows">
          {filtered.slice(0, shown).map((row) => (
            <li key={row.copy.id} className={row.reason}>
              <span className="price-mover-art">
                <CardImage src={row.printing.image_uri} alt="" size="small" fallback={<CardPlaceholder name={row.card.name} />} />
              </span>
              <span className="price-mover-name">
                <strong>{row.card.name}</strong>
                <small>
                  {row.printing.set_code.toUpperCase()} #{row.printing.collector_number} · {row.copy.finish} ·{" "}
                  {row.copy.condition} · {row.copy.language} · {row.locationName}
                </small>
              </span>
              <span className="trade-why">{why(row)}</span>
              <strong className="trade-price">{row.price === null ? "–" : formatEuro(row.price)}</strong>
              <span className="trade-actions">
                <a href={cardmarketUrl(row.card.name)} target="_blank" rel="noreferrer" className="text-button">
                  Cardmarket<span className="visually-hidden"> (opens a new tab)</span>
                </a>
                {row.reason === "marked" && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busyId !== null}
                    onClick={() =>
                      void act(row, async () => {
                        await updateManyOwnedCopies([row.copy.id], { for_trade: false });
                        return `Took ${row.card.name} off the trade list.`;
                      })
                    }
                  >
                    Unmark
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busyId !== null}
                  onClick={() =>
                    void act(row, async () => {
                      const result = await sellCopies([row.copy.id]);
                      return `${result.message}. You can undo it in History.`;
                    })
                  }
                >
                  {busyId === row.copy.id ? "..." : "Sold"}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {filtered.length > shown && (
        <button type="button" className="secondary-button trade-more" onClick={() => setShown((count) => count + PAGE)}>
          Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length.toLocaleString(APP_LOCALE)}
        </button>
      )}
    </section>
  );
}
