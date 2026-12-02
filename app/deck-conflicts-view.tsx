"use client";

import { APP_LOCALE } from "./locale";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import type { DeckNeed, Location } from "./actions";
import { deckConflicts } from "./deck-status";
import { sendLinesToPrint } from "./print-list";

type DeckConflictsViewProps = {
  /** null while the decks' lists are loading. */
  needs: DeckNeed[] | null;
  /** Why the lists could not be loaded. */
  error: string;
  onRetry: () => void;
  collection: Card[];
  locations: Location[];
};

/** Cards several decks want, and what is missing to have every deck built
 * at once (AP 4.3). Basic lands never show. */
export default function DeckConflictsView({
  needs,
  error,
  onRetry,
  collection,
  locations,
}: DeckConflictsViewProps) {
  const overview = useMemo(
    () => (needs ? deckConflicts(needs, collection, locations) : null),
    [needs, collection, locations]
  );
  const [status, setStatus] = useState("");
  const [printing, setPrinting] = useState(false);
  const router = useRouter();

  // Without the lists, nothing would look missing: say why instead.
  if (error || !overview) {
    return (
      <section className="deck-stats deck-conflicts" aria-label="Deck conflicts">
        {error ? (
          <div className="inline-error" role="alert">
            <p>The decks’ lists could not be loaded: {error}</p>
            <button type="button" className="secondary-button" onClick={onRetry}>
              Try again
            </button>
          </div>
        ) : (
          <p className="search-status" role="status">
            Loading the decks’ lists...
          </p>
        )}
      </section>
    );
  }

  const short = overview.shared.filter((row) => row.short > 0).length;
  const lentOut = overview.getBack.reduce((total, item) => total + item.quantity, 0);

  async function copyList() {
    const text = overview!.shortages.map((item) => `${item.quantity} ${item.name}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${text}\n`);
      setStatus("Copied to the clipboard.");
    } catch {
      setStatus("The browser did not allow copying.");
    }
  }

  async function print() {
    setPrinting(true);
    try {
      await sendLinesToPrint(
        overview!.shortages.map((item) => ({
          cardId: item.cardId,
          name: item.name,
          printingId: null,
          quantity: item.quantity,
        })),
        { kind: "conflicts" }
      );
      router.push("/print");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      setPrinting(false);
    }
  }

  return (
    <section className="deck-stats deck-conflicts" aria-label="Deck conflicts">
      <div className="deck-stat-tiles">
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Cards in several decks</span>
          <strong className="deck-stat-value">{overview.shared.length.toLocaleString(APP_LOCALE)}</strong>
          <small>
            {short > 0
              ? `${short.toLocaleString(APP_LOCALE)} of them with too few copies for all their decks.`
              : "You have enough copies of each for all its decks."}
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">Copies missing</span>
          <strong className="deck-stat-value">{overview.missing.toLocaleString(APP_LOCALE)}</strong>
          <small>
            To have every deck built at once, shared cards or not
            {lentOut > 0 ? `; ${lentOut.toLocaleString(APP_LOCALE)} of them lent out` : ""}. Proxies
            count as copies, as they fill a deck too; basic lands never count.
          </small>
        </div>
        <div className="deck-stat-tile">
          <span className="deck-stat-label">To buy or print</span>
          <div className="deck-conflicts-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => void copyList()}
              disabled={overview.shortages.length === 0}
            >
              Copy the missing cards as a list
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void print()}
              disabled={overview.shortages.length === 0 || printing}
            >
              {printing ? "Opening..." : "Print them as proxies"}
            </button>
          </div>
          <small role="status">
            {status ||
              (overview.shortages.length > 0
                ? `${overview.shortages.length.toLocaleString(APP_LOCALE)} ${
                    overview.shortages.length === 1 ? "card" : "cards"
                  }, e.g. for Cardmarket's Wants or a proxy printer.`
                : overview.getBack.length > 0
                  ? "Nothing to buy: what is missing is lent out."
                  : "Nothing is missing.")}
          </small>
        </div>
      </div>

      {overview.getBack.length > 0 && (
        <div className="deck-import-notes">
          <span>Lent out: ask for them back</span>
          <ul>
            {overview.getBack.map((item) => (
              <li key={item.name}>
                {item.quantity}× {item.name} ({item.borrowers.join(", ")})
              </li>
            ))}
          </ul>
        </div>
      )}

      {overview.shared.length === 0 ? (
        <p className="deck-list-empty">No card is in more than one deck’s list.</p>
      ) : (
        <div className="deck-conflicts-table-wrap">
          <table className="deck-conflicts-table">
            <caption className="visually-hidden">
              Cards in more than one deck, those with too few copies first
            </caption>
            <thead>
              <tr>
                <th scope="col">Card</th>
                <th scope="col">Decks: in the deck / listed</th>
                <th scope="col">Listed</th>
                <th scope="col">Your copies</th>
                <th scope="col">Missing</th>
              </tr>
            </thead>
            <tbody>
              {overview.shared.map((row) => (
                <tr key={row.cardId} className={row.short > 0 ? "short" : undefined}>
                  <th scope="row">{row.name}</th>
                  <td>
                    <ul>
                      {row.decks.map((deck) => (
                        <li key={deck.deckId}>
                          <Link href={`/locations/${deck.deckId}`}>{deck.name}</Link>{" "}
                          <span className={deck.have >= deck.need ? "complete" : undefined}>
                            {deck.have}/{deck.need}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td>{row.need}</td>
                  <td>
                    {row.available}
                    {row.lent > 0 && <small> (+{row.lent} lent)</small>}
                  </td>
                  <td>
                    {row.short > 0 ? (
                      <span className="deck-conflicts-short">
                        <span aria-hidden="true">!</span> {row.short}
                      </span>
                    ) : (
                      "–"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
