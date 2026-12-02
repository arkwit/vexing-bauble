"use client";

import { APP_LOCALE, compareText } from "./locale";
import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { takeDeckApart, type DeckView, type Location } from "./actions";
import Modal from "./components/modal";
import {
  planTakeApart,
  returnMoves,
  type ReturnItem,
  type TakeApartMode,
} from "./deck-take-apart";

type DeckTakeApartDialogProps = {
  deck: DeckView;
  collection: Card[];
  locations: Location[];
  onClose: () => void;
  onDone: (message: string) => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function copies(count: number) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "copy" : "copies"}`;
}

/** "C21 #263 · Foil · German": defaults (nonfoil, English) left out. */
function version(item: ReturnItem) {
  return [
    `${item.printing.set_code.toUpperCase()} #${item.printing.collector_number}`,
    item.finish !== "Nonfoil" ? item.finish : null,
    item.language !== "English" ? item.language : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Taking a deck apart (AP 4.2): the copies go back to their homes, ticked
 * off as you put them away; the deck and its list stay. */
export default function DeckTakeApartDialog({
  deck,
  collection,
  locations,
  onClose,
  onDone,
}: DeckTakeApartDialogProps) {
  const plans = useMemo(
    () => ({
      all: planTakeApart(deck, collection, locations, "all"),
      tidy: planTakeApart(deck, collection, locations, "tidy"),
    }),
    [deck, collection, locations]
  );
  const [mode, setMode] = useState<TakeApartMode>("all");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [targets, setTargets] = useState<Record<string, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const plan = plans[mode];
  const storage = locations
    .filter((location) => location.kind === "storage")
    .sort((a, b) => compareText(a.name, b.name));
  const everything = new Set(plan.groups.flatMap((group) => group.items.map((item) => item.key)));
  const moves = returnMoves(plan, ticked, targets);

  function toggle(key: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const result = await takeDeckApart(deck.id, moves, mode === "tidy");
      onDone(result.message);
    } catch (doneError) {
      setError(getErrorMessage(doneError));
      setBusy(false);
    }
  }

  /** `undefined` shows "Choose…", so that any place, Unassigned too, can be
   * picked for all items again and again. */
  const targetSelect = (
    value: number | null | undefined,
    label: string,
    onChange: (next: number | null) => void
  ) => (
    <select
      aria-label={label}
      value={value === undefined ? "choose" : (value ?? "")}
      onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
      disabled={busy}
    >
      {value === undefined && (
        <option value="choose" disabled>
          Choose…
        </option>
      )}
      <option value="">Unassigned</option>
      {storage.map((location) => (
        <option key={location.id} value={location.id}>
          {location.name}
        </option>
      ))}
    </select>
  );

  return (
    <Modal
      className="deck-list-modal deck-build-modal"
      titleId="deck-take-apart-title"
      eyebrow={`TAKE ${deck.name.toUpperCase()} APART`}
      title="Put the cards back"
      busy={busy}
      onClose={onClose}
    >
      <fieldset className="choice-list" disabled={busy}>
        <legend>What goes back</legend>
        <label>
          <input
            type="radio"
            name="deck-take-apart-mode"
            checked={mode === "all"}
            onChange={() => {
              setMode("all");
              setTicked(new Set());
            }}
          />
          <span>
            <strong>Take the whole deck apart ({copies(plans.all.copies)})</strong>
            <small>Every copy goes back; the deck and its list stay, ready to build again.</small>
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="deck-take-apart-mode"
            checked={mode === "tidy"}
            onChange={() => {
              setMode("tidy");
              setTicked(new Set());
            }}
          />
          <span>
            <strong>Tidy up ({copies(plans.tidy.copies)})</strong>
            <small>
              Only what the list no longer needs, e.g. after cards left it. Proxies and
              printings the list does not prefer go first.
            </small>
          </span>
        </label>
      </fieldset>

      {plan.copies === 0 ? (
        <p className="deck-list-empty">
          {mode === "tidy"
            ? "The deck holds nothing its list does not need."
            : "There are no copies in the deck to put back."}
        </p>
      ) : (
        <>
          <p className="import-description">
            Tick each card once it is back in place. Only what is ticked moves,
            so you can put things away in part. You can undo this in History.
          </p>
          <div className="deck-pick-groups">
            {plan.groups.map((group) => (
              <section key={group.key} className="deck-pick-group" aria-label={group.name}>
                <h3>{group.homeId === null ? "No home: you choose" : `Back to ${group.name}`}</h3>
                {group.homeId === null && group.items.length > 1 && (
                  <label className="deck-return-all">
                    <span>All into</span>
                    {targetSelect(undefined, "Put all copies without a home into", (next) =>
                      setTargets((current) => ({
                        ...current,
                        ...Object.fromEntries(group.items.map((item) => [item.key, next])),
                      }))
                    )}
                  </label>
                )}
                <ul>
                  {group.items.map((item) => (
                    <li key={item.key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={ticked.has(item.key)}
                          onChange={() => toggle(item.key)}
                          disabled={busy}
                        />
                        <span>
                          {item.copyIds.length}× {item.card.name}
                          <small>
                            {version(item)}
                            {item.proxy ? " · proxy" : ""}
                          </small>
                        </span>
                      </label>
                      {group.homeId === null &&
                        targetSelect(targets[item.key] ?? null, `Where ${item.card.name} goes`, (next) =>
                          setTargets((current) => ({ ...current, [item.key]: next }))
                        )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {plan.landBox.length > 0 && (
              <section className="deck-pick-group land-box" aria-label="Basic lands">
                <h3>Back into your land box</h3>
                <p>{plan.landBox.map((item) => `${item.quantity}× ${item.name}`).join(" · ")}</p>
                <small>Basic lands you have not scanned: nothing to book.</small>
              </section>
            )}
          </div>
        </>
      )}

      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setTicked(ticked.size === everything.size ? new Set() : everything)}
          disabled={busy || everything.size === 0}
        >
          {ticked.size === everything.size && everything.size > 0 ? "Untick all" : "Tick all"}
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void confirm()}
          disabled={busy || moves.length === 0}
        >
          {busy
            ? "Putting them back..."
            : moves.length === 0
              ? "Tick what you put back"
              : `Put ${copies(moves.length)} back`}
        </button>
      </div>
    </Modal>
  );
}
