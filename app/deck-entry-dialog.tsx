"use client";

import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import { getCardPrintings, updateDeckEntry, type DeckCategoryView } from "./actions";
import Modal from "./components/modal";
import VersionPicker from "./components/version-picker";
import {
  makePrimary,
  sameCategories,
  toggleCategory,
  type EntryCategory,
} from "./deck-categories";
import { ownedCounts, printingOptions } from "./deck-editor";
import { statusTitle, type DeckRow } from "./deck-view";

type DeckEntryDialogProps = {
  deckId: number;
  row: DeckRow;
  categories: DeckCategoryView[];
  collection: Card[];
  onClose: () => void;
  onSaved: () => void;
  onRemove: (row: DeckRow) => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** One card of the deck list: its printing, quantity and categories. */
export default function DeckEntryDialog({
  deckId,
  row,
  categories,
  collection,
  onClose,
  onSaved,
  onRemove,
}: DeckEntryDialogProps) {
  const [printings, setPrintings] = useState<ScryfallCard[] | null>(null);
  const [printing, setPrinting] = useState(row.printing_id === null ? "" : String(row.printing_id));
  const [quantity, setQuantity] = useState(String(row.quantity));
  const [entryCategories, setEntryCategories] = useState<EntryCategory[]>(row.categories);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getCardPrintings(row.oracle_id).then(
      (result) => active && setPrintings(result),
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [row.oracle_id]);

  const options = useMemo(
    () => printingOptions(printings ?? [], ownedCounts(collection, row.oracle_id)),
    [printings, collection, row.oracle_id]
  );
  const selected = options.find((option) => String(option.printingId) === printing);
  const ordered = [...categories].sort((left, right) => left.position - right.position);
  const count = Number(quantity);
  const validCount = Number.isInteger(count) && count >= 1 && count <= 999;
  const changes = {
    ...(validCount && count !== row.quantity ? { quantity: count } : {}),
    ...(selected && selected.printingId !== row.printing_id
      ? { printing_id: selected.printingId }
      : {}),
    ...(!sameCategories(entryCategories, row.categories) ? { categories: entryCategories } : {}),
  };

  async function save() {
    setBusy(true);
    setError("");
    try {
      await updateDeckEntry(deckId, row.id, changes);
      onSaved();
    } catch (saveError) {
      setError(getErrorMessage(saveError));
      setBusy(false);
    }
  }

  return (
    <Modal
      className="deck-entry-modal"
      titleId="deck-entry-title"
      eyebrow="IN THE DECK LIST"
      title={row.card_name}
      busy={busy}
      onClose={onClose}
    >
      <div className="deck-entry-layout">
        <div className="deck-entry-picker">
          {printings === null && !error ? (
            <p className="search-status">Loading the printings...</p>
          ) : (
            <VersionPicker
              label="Printing"
              cardName={row.card_name}
              imageUri={
                selected?.printing.image_uris?.normal ??
                selected?.printing.card_faces?.[0]?.image_uris?.normal ??
                row.image_uri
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
                ...options.map((option) => ({ value: String(option.printingId), label: option.label })),
              ]}
              value={printing}
              disabled={busy}
              onChange={setPrinting}
            />
          )}
        </div>
        <div className="deck-entry-fields">
          <label className="field deck-entry-quantity">
            <span>Quantity</span>
            <input
              type="number"
              min={1}
              max={999}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              disabled={busy}
            />
          </label>
          <fieldset className="deck-entry-categories" disabled={busy}>
            <legend>Categories</legend>
            {ordered.length === 0 ? (
              <p className="import-section-help">
                The deck has no categories yet; add some with “Categories”.
              </p>
            ) : (
              <ul>
                {ordered.map((category) => {
                  const item = entryCategories.find((entry) => entry.category_id === category.id);
                  return (
                    <li key={category.id} className={item ? "chosen" : undefined}>
                      <label>
                        <input
                          type="checkbox"
                          checked={item !== undefined}
                          onChange={() =>
                            setEntryCategories((current) => toggleCategory(current, category.id))
                          }
                        />
                        <span>
                          {category.name}
                          {!category.counts_in_deck && <small> · not counted</small>}
                        </span>
                      </label>
                      <label className="deck-entry-main">
                        <input
                          type="radio"
                          name="deck-entry-main"
                          checked={item?.is_primary ?? false}
                          onChange={() =>
                            setEntryCategories((current) => makePrimary(current, category.id))
                          }
                        />
                        <span>main</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <small className="field-help">
              The card shows under its main category; the others are extra
              tags. Without any, it is Uncategorized.
            </small>
          </fieldset>
          <p className="deck-entry-status">{statusTitle(row)}</p>
        </div>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button
          type="button"
          className="secondary-button deck-entry-remove"
          onClick={() => onRemove(row)}
          disabled={busy}
        >
          Remove from the list
        </button>
        <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void save()}
          disabled={busy || !validCount || Object.keys(changes).length === 0}
        >
          {busy ? "Saving..." : "Save"}
        </button>
      </div>
    </Modal>
  );
}
