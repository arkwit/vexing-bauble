"use client";

import { APP_LOCALE } from "./locale";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DeckView } from "./actions";
import Modal from "./components/modal";
import type { DeckSummary } from "./deck-view";
import { deckPrintLines } from "./print-jobs";
import { sendLinesToPrint } from "./print-list";

type DeckPrintDialogProps = {
  deck: DeckView;
  summary: DeckSummary;
  onClose: () => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const cards = (count: number) => `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "card" : "cards"}`;

/** "Print proxies" on a deck page (AP 5.2): opens the print page with the
 * cards the deck lacks, basic lands never. */
export default function DeckPrintDialog({ deck, summary, onClose }: DeckPrintDialogProps) {
  const router = useRouter();
  const notOwned = deckPrintLines(summary, deck.categories, "not-owned");
  const lacking = deckPrintLines(summary, deck.categories, "lacking");
  const count = (lines: typeof lacking) => lines.reduce((total, line) => total + line.quantity, 0);
  const [which, setWhich] = useState<"not-owned" | "lacking">(
    count(notOwned) > 0 ? "not-owned" : "lacking"
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lines = which === "not-owned" ? notOwned : lacking;

  async function open() {
    setBusy(true);
    setError("");
    try {
      await sendLinesToPrint(lines, {
        kind: "deck",
        deckId: deck.id,
        deckName: deck.name,
        added: false,
      });
      router.push("/print");
    } catch (sendError) {
      setError(getErrorMessage(sendError));
      setBusy(false);
    }
  }

  return (
    <Modal
      className="deck-list-modal"
      titleId="deck-print-title"
      eyebrow={`PRINT ${deck.name.toUpperCase()}`}
      title="Print proxies"
      busy={busy}
      onClose={onClose}
    >
      {count(lacking) === 0 ? (
        <p className="deck-list-empty">The deck lacks no card to print; basic lands never count.</p>
      ) : (
        <fieldset className="choice-list" disabled={busy}>
          <legend>Which cards</legend>
          <label>
            <input
              type="radio"
              name="deck-print-which"
              checked={which === "not-owned"}
              onChange={() => setWhich("not-owned")}
              disabled={count(notOwned) === 0}
            />
            <span>
              <strong>The cards you do not own ({cards(count(notOwned))})</strong>
              <small>Nowhere in your collection: to play them before buying them.</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="deck-print-which"
              checked={which === "lacking"}
              onChange={() => setWhich("lacking")}
            />
            <span>
              <strong>Everything the deck lacks ({cards(count(lacking))})</strong>
              <small>
                Also cards in storage, in other decks or lent out: to have this deck
                built without taking them.
              </small>
            </span>
          </label>
        </fieldset>
      )}
      <p className="import-description">
        The print page opens with exactly these cards, each in the printing the list
        asks for, else the one you own most copies of, else the latest one to play
        with. A list you had there is put
        aside. Once printed, you can put them into {deck.name} as proxies. Basic lands
        and the maybeboard are left out.
      </p>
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
          className="primary-button"
          onClick={() => void open()}
          disabled={busy || count(lines) === 0}
        >
          {busy ? "Opening..." : `Print ${cards(count(lines))}`}
        </button>
      </div>
    </Modal>
  );
}
