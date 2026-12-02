"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import { importDeckList, resolveCards } from "./actions";
import Modal from "./components/modal";
import { checkableLines, MAX_LINES, planDeckImport, type DeckImportPlan } from "./deck-editor";
import { readDeckList } from "./deck-list";

type DeckImportDialogProps = {
  deckId: number;
  deckName: string;
  /** A Commander deck: in an MTGO list, one or two cards after the blank
   * line are its commanders rather than a sideboard. */
  commander: boolean;
  /** Cards in the list now. */
  listed: number;
  onClose: () => void;
  onImported: (message: string) => void;
};

const PLACEHOLDER = `1x Atraxa, Praetors' Voice (2x2) 190 [Commander{top}]
1x Sol Ring (c21) 263 [Ramp]
4 Lightning Bolt
SB: 2 Pyroblast`;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function cards(count: number) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "card" : "cards"}`;
}

/** Pastes a list from Archidekt, Moxfield, MTG Arena or MTGO into the deck
 * list, with a preview first. */
export default function DeckImportDialog({
  deckId,
  deckName,
  commander,
  listed,
  onClose,
  onImported,
}: DeckImportDialogProps) {
  const [text, setText] = useState("");
  const [replace, setReplace] = useState(false);
  const [plan, setPlan] = useState<DeckImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function check(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const list = readDeckList(text, { commander });
    if (list.lines.length === 0) {
      setError("Paste at least one card, for example “4 Lightning Bolt”.");
      return;
    }
    if (list.lines.length > MAX_LINES) {
      setError(
        `The list has ${list.lines.length.toLocaleString(APP_LOCALE)} different lines; at most ${MAX_LINES.toLocaleString(APP_LOCALE)} can be imported at once.`
      );
      return;
    }
    // Lines the backend would refuse are left out, not the whole list.
    const { valid, invalid } = checkableLines(list.lines);
    setBusy(true);
    setError("");
    try {
      const matches = valid.length
        ? await resolveCards(
            valid.map((line) => ({
              name: line.name,
              set_code: line.setCode,
              collector_number: line.collectorNumber,
            }))
          )
        : [];
      setPlan(planDeckImport({ ...list, lines: valid }, matches, replace, invalid));
    } catch (checkError) {
      setError(getErrorMessage(checkError));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!plan) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await importDeckList(deckId, { ...plan.input, replace });
      onImported(result.message);
    } catch (importError) {
      setError(getErrorMessage(importError));
      setBusy(false);
    }
  }

  const modeChoice = listed > 0 && (
    <fieldset className="choice-list" disabled={busy}>
      <legend>The list has {cards(listed)} already</legend>
      <label>
        <input
          type="radio"
          name="deck-import-mode"
          checked={!replace}
          onChange={() => setReplace(false)}
        />
        <span>
          <strong>Add to it</strong>
          <small>
            Cards it has already get more copies, unless the list names
            another printing or category for them.
          </small>
        </span>
      </label>
      <label>
        <input
          type="radio"
          name="deck-import-mode"
          checked={replace}
          onChange={() => setReplace(true)}
        />
        <span>
          <strong>Replace it</strong>
          <small>The pasted list becomes the deck list, its categories included.</small>
        </span>
      </label>
    </fieldset>
  );

  return (
    <Modal
      className="import-modal deck-import-modal"
      titleId="deck-import-title"
      eyebrow={`DECK LIST OF ${deckName.toUpperCase()}`}
      title="Import a list"
      busy={busy}
      onClose={onClose}
    >
      {plan === null ? (
        <form className="deck-list-form" onSubmit={check}>
          <p className="import-description">
            Paste a deck list. Cards come from the card catalog, so you need
            not own them. Archidekt’s categories ([Ramp]) and the sections of
            Moxfield and MTG Arena (Commander, Sideboard, Maybeboard) are kept.
          </p>
          <label className="field">
            <span>Deck list</span>
            <textarea
              className="deck-list-input"
              rows={14}
              placeholder={PLACEHOLDER}
              value={text}
              onChange={(event) => setText(event.target.value)}
              autoFocus
            />
          </label>
          {modeChoice}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button className="primary-button" disabled={busy || !text.trim()}>
              {busy ? "Looking up the cards..." : "Check the list"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="deck-list-summary">
            <span>
              <strong>{plan.cards.toLocaleString(APP_LOCALE)}</strong>{" "}
              {plan.cards === 1 ? "card" : "cards"} found
            </span>
            {plan.counting !== plan.cards && (
              <span>
                <strong>{plan.counting.toLocaleString(APP_LOCALE)}</strong> of them count
                towards the deck
              </span>
            )}
            {plan.notFound.length + plan.invalid.length > 0 && (
              <span className="deck-import-warning">
                <strong>{plan.notFound.length + plan.invalid.length}</strong>{" "}
                {plan.notFound.length + plan.invalid.length === 1 ? "line" : "lines"} left out
              </span>
            )}
            {plan.input.categories.length > 0 && (
              <span>
                <strong>{plan.input.categories.length}</strong>{" "}
                {plan.input.categories.length === 1 ? "category" : "categories"}
              </span>
            )}
          </div>

          {plan.notFound.length > 0 && (
            <div className="deck-list-missing">
              <span>Not in the card catalog; left out</span>
              <ul>
                {plan.notFound.map((line, index) => (
                  <li key={index}>
                    {line.quantity}× {line.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.invalid.length > 0 && (
            <div className="deck-list-missing">
              <span>Lines that cannot be imported; left out</span>
              <ul>
                {plan.invalid.map(({ line, reason }, index) => (
                  <li key={index}>
                    {line.quantity.toLocaleString(APP_LOCALE)}×{" "}
                    {line.name.length > 60 ? `${line.name.slice(0, 60)}…` : line.name} ({reason})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.otherPrinting.length > 0 && (
            <div className="deck-import-notes">
              <span>Printings the catalog lacks; another one is used</span>
              <ul>
                {plan.otherPrinting.map(({ line, match }, index) => (
                  <li key={index}>
                    {match.card!.name}: {line.setCode?.toUpperCase()}
                    {line.collectorNumber ? ` #${line.collectorNumber}` : ""} →{" "}
                    {match.printing
                      ? `${match.printing.set_code.toUpperCase()} #${match.printing.collector_number}`
                      : "no printing"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {plan.input.categories.length > 0 && (
            <p className="import-section-help">
              Categories:{" "}
              {plan.input.categories
                .map((category) =>
                  category.counts_in_deck ? category.name : `${category.name} (not counted)`
                )
                .join(" · ")}
            </p>
          )}
          <details className="deck-import-lines">
            <summary>Show the {cards(plan.cards)}</summary>
            <ul>
              {plan.found.map(({ line, match }, index) => (
                <li key={index}>
                  <span>{line.quantity}</span>
                  <span>{match.card!.name}</span>
                  <small>
                    {match.printing
                      ? `${match.printing.set_code.toUpperCase()} #${match.printing.collector_number}`
                      : ""}
                    {line.categories.length > 0 ? ` · ${line.categories.join(", ")}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          </details>
          {modeChoice}
          <p className="import-section-help">You can undo the import in History.</p>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setPlan(null)}
              disabled={busy}
            >
              Back
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void runImport()}
              disabled={busy || plan.cards === 0}
            >
              {busy
                ? "Importing..."
                : replace && listed > 0
                  ? `Replace the list with ${cards(plan.cards)}`
                  : `Import ${cards(plan.cards)}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
