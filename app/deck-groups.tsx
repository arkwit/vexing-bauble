"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import { CardImage, CardPlaceholder } from "./components/card-image";
import { statusLabel, statusTitle, type DeckGroup, type DeckRow } from "./deck-view";

export type DeckLayout = "stacks" | "list";

type DeckGroupsProps = {
  layout: DeckLayout;
  groups: DeckGroup[];
  busyIds: ReadonlySet<number>;
  onQuantity: (row: DeckRow, quantity: number) => void;
  onRemove: (row: DeckRow) => void;
  onOpen: (row: DeckRow) => void;
  /** Dropped on another category (null: Uncategorized). */
  onMove: (row: DeckRow, categoryId: number | null) => void;
};

const DRAG_TYPE = "application/x-vexing-deck-entry";

function mainCategory(row: DeckRow) {
  return row.categories.find((item) => item.is_primary)?.category_id ?? null;
}

/** The deck list by main category, as card stacks or as a list; cards can
 * be dragged from one category to another. */
export default function DeckGroups({
  layout,
  groups,
  busyIds,
  onQuantity,
  onRemove,
  onOpen,
  onMove,
}: DeckGroupsProps) {
  const [dragging, setDragging] = useState<DeckRow | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // While dragging, Uncategorized is a place to drop cards even when empty.
  const shown =
    dragging && !groups.some((group) => group.categoryId === null)
      ? [
          ...groups,
          {
            key: "uncategorized",
            categoryId: null,
            name: "Uncategorized",
            countsInDeck: true,
            quantity: 0,
            rows: [],
          },
        ]
      : groups;

  function dragProps(row: DeckRow) {
    return {
      draggable: !busyIds.has(row.id),
      onDragStart: (event: React.DragEvent) => {
        event.dataTransfer.setData(DRAG_TYPE, String(row.id));
        event.dataTransfer.effectAllowed = "move";
        setDragging(row);
      },
      onDragEnd: () => {
        setDragging(null);
        setOver(null);
      },
    };
  }

  function dropProps(group: DeckGroup) {
    const accepts = dragging !== null && mainCategory(dragging) !== group.categoryId;
    return {
      onDragOver: (event: React.DragEvent) => {
        if (accepts) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setOver(group.key);
        }
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOver((current) => (current === group.key ? null : current));
        }
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        if (dragging && accepts) {
          onMove(dragging, group.categoryId);
        }
        setDragging(null);
        setOver(null);
      },
    };
  }

  return (
    <div className={`deck-list-groups deck-layout-${layout}${dragging ? " dragging" : ""}`}>
      {shown.map((group) => (
        <section
          key={group.key}
          className={[
            "deck-list-group",
            group.countsInDeck ? "" : "not-counted",
            over === group.key ? "drop-target" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-label={group.name}
          {...dropProps(group)}
        >
          <h3>
            {group.name} <span>{group.quantity.toLocaleString(APP_LOCALE)}</span>
            {!group.countsInDeck && <small> · not counted</small>}
          </h3>
          {group.rows.length === 0 ? (
            <p className="deck-group-empty">{dragging ? "Drop here" : "No cards yet"}</p>
          ) : layout === "list" ? (
            <ul>
              {group.rows.map((row) => {
                const busy = busyIds.has(row.id);
                return (
                  <li
                    key={row.id}
                    className={busy ? "busy" : undefined}
                    data-entry={row.id}
                    {...dragProps(row)}
                  >
                    <span className="deck-row-quantity">
                      <button
                        type="button"
                        aria-label={`One ${row.card_name} less`}
                        onClick={() => onQuantity(row, row.quantity - 1)}
                        disabled={busy || row.quantity <= 1}
                      >
                        −
                      </button>
                      <span>{row.quantity}</span>
                      <button
                        type="button"
                        aria-label={`One ${row.card_name} more`}
                        onClick={() => onQuantity(row, row.quantity + 1)}
                        disabled={busy || row.quantity >= 999}
                      >
                        +
                      </button>
                    </span>
                    <span className="deck-row-name">
                      <button
                        type="button"
                        className="deck-row-open"
                        title="Printing, quantity and categories"
                        onClick={() => onOpen(row)}
                        disabled={busy}
                      >
                        {row.card_name}
                      </button>
                      {row.set_code && (
                        <small>
                          {row.set_code.toUpperCase()} #{row.collector_number}
                        </small>
                      )}
                    </span>
                    <span className={`deck-row-status ${row.status}`} title={statusTitle(row)}>
                      {statusLabel(row)}
                    </span>
                    <button
                      type="button"
                      className="deck-row-remove"
                      aria-label={`Remove ${row.card_name}`}
                      title="Remove from the list"
                      onClick={() => onRemove(row)}
                      disabled={busy}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className="deck-stack">
              {group.rows.map((row) => (
                <li
                  key={row.id}
                  className={`deck-stack-card ${row.status}${busyIds.has(row.id) ? " busy" : ""}`}
                  data-entry={row.id}
                  {...dragProps(row)}
                >
                  <button
                    type="button"
                    title={`${row.card_name} · ${statusTitle(row)}`}
                    aria-label={`${row.quantity} ${row.card_name}, ${statusLabel(row)}`}
                    onClick={() => onOpen(row)}
                  >
                    <CardImage
                      className="deck-stack-image"
                      src={row.image_uri}
                      alt=""
                      loading="lazy"
                      fallback={<CardPlaceholder name={row.card_name} detail={row.card_name} />}
                    />
                    {row.quantity > 1 && <span className="deck-stack-quantity">{row.quantity}×</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
