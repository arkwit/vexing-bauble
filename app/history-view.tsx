"use client";

import { APP_LOCALE } from "./locale";
import { useEffect, useState } from "react";
import { getActivity, undoActivity, type ActivityEntry } from "./actions";

type HistoryViewProps = {
  /** Reloads copies and locations after an undo changed them. */
  onChanged: () => Promise<unknown>;
};

const ACTION_ICONS: Record<string, string> = {
  add: "+",
  category_delete: "≡",
  deck_build: "⇢",
  deck_take_apart: "⇠",
  deck_import: "≡",
  edit: "✎",
  delete: "×",
  import: "↑",
  lend: "→",
  loan_return: "←",
  location_convert: "⇄",
  location_delete: "▤",
  sell: "€",
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString(APP_LOCALE, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function HistoryView({ onChanged }: HistoryViewProps) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function load() {
    try {
      setEntries(await getActivity());
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    }
  }

  // Also runs when Next shows the kept-alive page again, so changes made on
  // other pages meanwhile appear.
  useEffect(() => {
    let active = true;
    getActivity().then(
      (result) => active && setEntries(result),
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, []);

  async function confirmUndo(entry: ActivityEntry) {
    setBusyId(entry.id);
    setError("");
    setMessage("");
    try {
      await undoActivity(entry.id);
      setConfirmingId(null);
      setMessage(`Undone: ${entry.summary}`);
      await Promise.all([load(), onChanged()]);
    } catch (undoError) {
      setError(getErrorMessage(undoError));
      // Something changed meanwhile; show what can be undone now.
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="history-section" aria-label="History">
      {message && (
        <div className="notice" role="status">
          <span aria-hidden="true">✓</span>
          {message}
          <button aria-label="Dismiss message" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
      {error && (
        <div className="inline-error page-error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}

      {entries === null ? (
        !error && <p className="search-status">Loading history...</p>
      ) : entries.length === 0 ? (
        <div className="history-empty">
          <strong>Nothing has changed yet</strong>
          <p>
            Adding, editing, moving, deleting and importing copies shows up
            here, and each step can be undone.
          </p>
        </div>
      ) : (
        <ol className="history-list">
          {entries.map((entry) => {
            const undone = entry.undone_at !== null;
            const confirming = confirmingId === entry.id;
            const busy = busyId === entry.id;
            return (
              <li
                key={entry.id}
                className={`history-entry${undone ? " undone" : ""}`}
              >
                <span className="history-icon" aria-hidden="true">
                  {ACTION_ICONS[entry.action] ?? "•"}
                </span>
                <div className="history-body">
                  <p className="history-summary">{entry.summary}</p>
                  <p className="history-meta">
                    <time dateTime={entry.created_at}>
                      {formatTime(entry.created_at)}
                    </time>
                    {entry.undone_at && (
                      <> · undone {formatTime(entry.undone_at)}</>
                    )}
                  </p>
                  {!undone && entry.blocked_by && (
                    <p className="history-blocked">{entry.blocked_by}</p>
                  )}
                  {confirming && (
                    <div className="history-confirm">
                      <p>{entry.undo_effect}</p>
                      <div>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => setConfirmingId(null)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => void confirmUndo(entry)}
                          disabled={busy}
                        >
                          {busy ? "Undoing..." : "Undo"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {undone ? (
                  <span className="history-badge">Undone</span>
                ) : (
                  !confirming && (
                    <button
                      type="button"
                      className="secondary-button history-undo"
                      onClick={() => {
                        setConfirmingId(entry.id);
                        setMessage("");
                      }}
                      disabled={entry.blocked_by !== null || busyId !== null}
                      title={entry.blocked_by ?? entry.undo_effect}
                    >
                      Undo
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ol>
      )}
      {entries !== null && entries.length > 0 && (
        <p className="history-footnote">
          The latest {entries.length.toLocaleString(APP_LOCALE)} changes, newest first.
          Undo goes back one step at a time: a change can be undone once the
          later changes to the same copies are undone.
        </p>
      )}
    </section>
  );
}
