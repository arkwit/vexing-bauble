"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import {
  addDeckCategories,
  addDeckCategory,
  deleteDeckCategory,
  orderDeckCategories,
  updateDeckCategory,
  type DeckCategoryView,
  type DeckView,
} from "./actions";
import Modal from "./components/modal";
import {
  CATEGORY_TEMPLATES,
  missingFromTemplate,
  moveCategory,
  templateFor,
} from "./deck-categories";
import { isBoardName } from "./deck-list";

type DeckCategoriesDialogProps = {
  deck: DeckView;
  onClose: () => void;
  /** Reloads the deck after a change. */
  onChanged: () => Promise<void>;
  /** After deleting a category: a message for the page. */
  onDeleted: (message: string) => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function cards(count: number) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "card" : "cards"}`;
}

/** `drafts` without the draft for `id`. */
function withoutDraft(drafts: Record<number, string>, id: number) {
  const next = { ...drafts };
  delete next[id];
  return next;
}

/** The deck's categories: add, rename, reorder, count or not, delete. */
export default function DeckCategoriesDialog({
  deck,
  onClose,
  onChanged,
  onDeleted,
}: DeckCategoriesDialogProps) {
  const [names, setNames] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const categories = [...deck.categories].sort(
    (left, right) => left.position - right.position || left.id - right.id
  );
  const template = templateFor(deck.format);
  const otherTemplate = CATEGORY_TEMPLATES.find((item) => item.key !== template.key)!;
  const missing = missingFromTemplate(template, deck.categories);

  function cardsIn(category: DeckCategoryView) {
    return deck.entries
      .filter((entry) => entry.categories.some((item) => item.category_id === category.id))
      .reduce((total, entry) => total + entry.quantity, 0);
  }

  /** Runs a change and reloads the deck; errors show in the dialog. */
  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await change();
      await onChanged();
      return true;
    } catch (changeError) {
      setError(getErrorMessage(changeError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function rename(category: DeckCategoryView) {
    const name = (names[category.id] ?? category.name).trim();
    if (!name || name === category.name) {
      setNames((current) => withoutDraft(current, category.id));
      return;
    }
    if (await run(() => updateDeckCategory(deck.id, category.id, { name }))) {
      setNames((current) => withoutDraft(current, category.id));
    }
  }

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      return;
    }
    const board = isBoardName(name);
    if (
      await run(() =>
        addDeckCategory(deck.id, { name, counts_in_deck: !board, counts_in_price: !board })
      )
    ) {
      setNewName("");
    }
  }

  async function remove(category: DeckCategoryView) {
    const count = cardsIn(category);
    if (
      !window.confirm(
        `Delete the category “${category.name}”?${
          count ? ` Its ${cards(count)} stay in the list, under their next category or Uncategorized.` : ""
        } You can undo this in History.`
      )
    ) {
      return;
    }
    if (await run(() => deleteDeckCategory(deck.id, category.id))) {
      onDeleted(`Deleted the category ${category.name}. You can undo it in History.`);
    }
  }

  return (
    <Modal
      className="import-modal deck-categories-modal"
      titleId="deck-categories-title"
      eyebrow={`DECK LIST OF ${deck.name.toUpperCase()}`}
      title="Categories"
      busy={busy}
      onClose={onClose}
    >
      <p className="import-description">
        Cards show under their main category, in this order. Categories that
        do not count, like Sideboard and Maybeboard, stay out of the card
        count; those that do not count in price will stay out of the price.
      </p>

      {categories.length === 0 ? (
        <p className="deck-list-empty">No categories yet. Start with a template, or add your own.</p>
      ) : (
        <ul className="deck-category-list">
          {categories.map((category, index) => (
            <li key={category.id}>
              <span className="deck-category-order">
                <button
                  type="button"
                  aria-label={`Move ${category.name} up`}
                  onClick={() =>
                    void run(() => orderDeckCategories(deck.id, moveCategory(categories, category.id, -1)))
                  }
                  disabled={busy || index === 0}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${category.name} down`}
                  onClick={() =>
                    void run(() => orderDeckCategories(deck.id, moveCategory(categories, category.id, 1)))
                  }
                  disabled={busy || index === categories.length - 1}
                >
                  ↓
                </button>
              </span>
              <input
                aria-label={`Name of ${category.name}`}
                maxLength={80}
                value={names[category.id] ?? category.name}
                onChange={(event) =>
                  setNames((current) => ({ ...current, [category.id]: event.target.value }))
                }
                onBlur={() => void rename(category)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
                disabled={busy}
              />
              <label>
                <input
                  type="checkbox"
                  checked={category.counts_in_deck}
                  onChange={(event) =>
                    void run(() =>
                      updateDeckCategory(deck.id, category.id, { counts_in_deck: event.target.checked })
                    )
                  }
                  disabled={busy}
                />
                <span>counts in deck</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={category.counts_in_price}
                  onChange={(event) =>
                    void run(() =>
                      updateDeckCategory(deck.id, category.id, { counts_in_price: event.target.checked })
                    )
                  }
                  disabled={busy}
                />
                <span>counts in price</span>
              </label>
              <small>{cards(cardsIn(category))}</small>
              <button
                type="button"
                className="deck-row-remove"
                aria-label={`Delete ${category.name}`}
                title="Delete the category"
                onClick={() => void remove(category)}
                disabled={busy}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="deck-category-add" onSubmit={add}>
        <label className="field">
          <span>New category</span>
          <input
            maxLength={80}
            placeholder="e.g. Ramp"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            disabled={busy}
          />
        </label>
        <button className="secondary-button" disabled={busy || !newName.trim()}>
          Add
        </button>
      </form>

      <div className="deck-category-templates">
        <button
          type="button"
          className="secondary-button"
          onClick={() => void run(() => addDeckCategories(deck.id, missing))}
          disabled={busy || missing.length === 0}
        >
          {missing.length === 0
            ? `All ${template.label} categories are there`
            : `Add the ${template.label} categories`}
        </button>
        <small>
          {missing.length > 0
            ? missing.map((category) => category.name).join(" · ")
            : ""}
        </small>
        <button
          type="button"
          className="text-button"
          onClick={() =>
            void run(() =>
              addDeckCategories(deck.id, missingFromTemplate(otherTemplate, deck.categories))
            )
          }
          disabled={busy || missingFromTemplate(otherTemplate, deck.categories).length === 0}
        >
          or those for {otherTemplate.label}
        </button>
      </div>

      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="primary-button" onClick={onClose} disabled={busy}>
          Done
        </button>
      </div>
    </Modal>
  );
}
