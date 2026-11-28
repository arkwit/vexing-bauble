"use client";

import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import { getCardPrintings, updateDeckEntry, type DeckEntryView } from "./actions";
import Modal from "./components/modal";
import VersionPicker from "./components/version-picker";
import { ownedCounts, printingOptions } from "./deck-editor";

type DeckPrintingDialogProps = {
  deckId: number;
  entry: DeckEntryView;
  collection: Card[];
  onClose: () => void;
  onSaved: () => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** Picks an entry's preferred printing: its image, and what building the
 * deck will look for first. */
export default function DeckPrintingDialog({
  deckId,
  entry,
  collection,
  onClose,
  onSaved,
}: DeckPrintingDialogProps) {
  const [printings, setPrintings] = useState<ScryfallCard[] | null>(null);
  const [value, setValue] = useState(entry.printing_id === null ? "" : String(entry.printing_id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getCardPrintings(entry.oracle_id).then(
      (result) => active && setPrintings(result),
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [entry.oracle_id]);

  const options = useMemo(
    () => printingOptions(printings ?? [], ownedCounts(collection, entry.oracle_id)),
    [printings, collection, entry.oracle_id]
  );
  const selected = options.find((option) => String(option.printingId) === value);
  const unchanged = value === (entry.printing_id === null ? "" : String(entry.printing_id));

  async function save() {
    setBusy(true);
    setError("");
    try {
      await updateDeckEntry(deckId, entry.id, { printing_id: Number(value) });
      onSaved();
    } catch (saveError) {
      setError(getErrorMessage(saveError));
      setBusy(false);
    }
  }

  return (
    <Modal
      className="deck-printing-modal"
      titleId="deck-printing-title"
      eyebrow="PREFERRED PRINTING"
      title={entry.card_name}
      busy={busy}
      onClose={onClose}
    >
      <p className="import-description">
        The printing shows in the list, and building the deck looks for its
        copies first. Printings you own come first.
      </p>
      {printings === null && !error ? (
        <p className="search-status">Loading the printings...</p>
      ) : (
        <div className="deck-printing-picker">
          <VersionPicker
            label={entry.card_name}
            cardName={entry.card_name}
            imageUri={
              selected?.printing.image_uris?.normal ??
              selected?.printing.card_faces?.[0]?.image_uris?.normal ??
              entry.image_uri
            }
            detail={
              selected
                ? `${selected.printing.set_name} · #${selected.printing.collector_number}`
                : "No printing chosen"
            }
            tone={selected && selected.owned > 0 ? "positive" : "neutral"}
            badge={selected ? (selected.owned > 0 ? `${selected.owned} owned` : "Not owned") : undefined}
            options={[
              ...(selected ? [] : [{ value: "", label: "Choose a printing", disabled: true }]),
              ...options.map((option) => ({
                value: String(option.printingId),
                label: option.label,
              })),
            ]}
            value={value}
            disabled={busy}
            onChange={setValue}
          />
        </div>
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
          className="primary-button"
          onClick={() => void save()}
          disabled={busy || unchanged || !selected}
        >
          {busy ? "Saving..." : "Use this printing"}
        </button>
      </div>
    </Modal>
  );
}
