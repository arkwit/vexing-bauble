"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { updateManyOwnedCopies, type Binder } from "./actions";
import {
  copyIdsToAssign,
  matchDeckList,
  parseDeckList,
  type CardVersion,
  type DeckListMatch,
  type DeckListSlot,
} from "./deck-list";

type DeckListDialogProps = {
  collection: Card[];
  binders: Binder[];
  initialBinderId: number | null;
  onClose: () => void;
  onAssigned: (copyCount: number, binder: Binder) => Promise<void>;
};

type SlotStatus = "assign" | "move" | "in-binder" | "skip";

const PLACEHOLDER_LIST = `4 Lightning Bolt
1 Sol Ring (C21) 263
1x Scavenger Regent`;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function DeckListDialog({
  collection,
  binders,
  initialBinderId,
  onClose,
  onAssigned,
}: DeckListDialogProps) {
  const [listText, setListText] = useState("");
  const [binderId, setBinderId] = useState<number | null>(
    initialBinderId ?? binders[0]?.id ?? null
  );
  const [matches, setMatches] = useState<DeckListMatch[] | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const binder = binders.find((candidate) => candidate.id === binderId) ?? null;
  const binderNames = useMemo(
    () => new Map(binders.map((candidate) => [candidate.id, candidate.name])),
    [binders]
  );
  const selectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of Object.values(selections)) {
      if (key) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }, [selections]);

  function handleFindCards(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (binderId === null) {
      return;
    }
    const lines = parseDeckList(listText);
    if (lines.length === 0) {
      setError("Paste at least one card, for example “4 Lightning Bolt”.");
      return;
    }
    const result = matchDeckList(lines, collection, binderId);
    setMatches(result);
    setSelections(
      Object.fromEntries(
        result.flatMap((match) =>
          match.slots.map((slot) => [slot.id, slot.defaultKey ?? ""])
        )
      )
    );
    setError("");
  }

  async function handleAssign() {
    if (!matches || !binder) {
      return;
    }
    const copyIds = copyIdsToAssign(matches, selections, binder.id);
    if (copyIds.length === 0) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      await updateManyOwnedCopies(copyIds, { binder_id: binder.id });
      await onAssigned(copyIds.length, binder);
    } catch (assignError) {
      setError(getErrorMessage(assignError));
      setBusy(false);
    }
  }

  function getStatus(slot: DeckListSlot): SlotStatus {
    const version = slot.versions.find(
      (candidate) => candidate.key === selections[slot.id]
    );
    if (!version) {
      return "skip";
    }
    if (version.binderId === binderId) {
      return "in-binder";
    }
    return version.binderId === null ? "assign" : "move";
  }

  // Short enough to stay readable in the closed menu: defaults (nonfoil,
  // English, unassigned) are left out.
  function describeVersion(version: CardVersion, available: number) {
    const location =
      version.binderId === null
        ? null
        : version.binderId === binderId
          ? "in this binder"
          : `in ${binderNames.get(version.binderId) ?? "another binder"}`;
    const details = [
      `${version.printing.set_code.toUpperCase()} #${version.printing.collector_number}`,
      version.finish !== "Nonfoil" ? version.finish : null,
      version.language !== "English" ? version.language : null,
      location,
    ]
      .filter(Boolean)
      .join(" · ");
    return `${details} (${Math.max(available, 0)} free)`;
  }

  const slots = matches?.flatMap((match) => match.slots) ?? [];
  const statusCounts = slots.reduce<Record<SlotStatus, number>>(
    (counts, slot) => {
      counts[getStatus(slot)] += 1;
      return counts;
    },
    { assign: 0, move: 0, "in-binder": 0, skip: 0 }
  );
  const assignCount = statusCounts.assign + statusCounts.move;
  const missingMatches = matches?.filter((match) => match.missing > 0) ?? [];
  const missingTotal = missingMatches.reduce(
    (total, match) => total + match.missing,
    0
  );

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <section
        className="modal deck-list-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="deck-list-title"
      >
        <div className="modal-header">
          <div>
            <p className="eyebrow">FILL A BINDER FROM A LIST</p>
            <h2 id="deck-list-title">Assign deck list</h2>
          </div>
          <button
            className="modal-close"
            aria-label="Close"
            onClick={onClose}
            disabled={busy}
          >
            ×
          </button>
        </div>

        {matches === null || binder === null ? (
          <form className="deck-list-form" onSubmit={handleFindCards}>
            <p className="import-description">
              Paste a deck or card list. Matching copies from your collection
              are shown next, where you can pick which version goes into the
              binder before anything is changed.
            </p>
            {binders.length === 0 ? (
              <p className="inline-error">
                You have no binders yet. Create one with Manage binders first.
              </p>
            ) : (
              <label className="field">
                <span>Binder</span>
                <select
                  value={binderId ?? ""}
                  onChange={(event) => setBinderId(Number(event.target.value))}
                >
                  {binders.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span>Card list</span>
              <textarea
                className="deck-list-input"
                rows={12}
                placeholder={PLACEHOLDER_LIST}
                value={listText}
                onChange={(event) => setListText(event.target.value)}
              />
              <small className="field-help">
                One card per line, with an optional count and set, as exported
                by Moxfield, Archidekt, MTG Arena or MTGO.
              </small>
            </label>
            {error && <p className="inline-error">{error}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                className="primary-button"
                disabled={!listText.trim() || binderId === null}
              >
                Find cards
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="import-description">
              Choose the version for each card going into{" "}
              <strong>{binder.name}</strong>. Copies in other binders are only
              moved if you pick them.
            </p>
            <div className="deck-list-summary">
              <span>
                <strong>{assignCount}</strong> to assign
              </span>
              {statusCounts.move > 0 && (
                <span>
                  <strong>{statusCounts.move}</strong> moved from other binders
                </span>
              )}
              <span>
                <strong>{statusCounts["in-binder"]}</strong> already in binder
              </span>
              {statusCounts.skip > 0 && (
                <span>
                  <strong>{statusCounts.skip}</strong> not assigned
                </span>
              )}
              {missingTotal > 0 && (
                <span>
                  <strong>{missingTotal}</strong> not in collection
                </span>
              )}
            </div>

            {slots.length > 0 && (
              <div className="deck-list-grid">
                {matches.flatMap((match) =>
                  match.slots.map((slot, index) => {
                    const selectedKey = selections[slot.id] ?? "";
                    const selected = slot.versions.find(
                      (version) => version.key === selectedKey
                    );
                    const shown = selected ?? slot.versions[0];
                    const status = getStatus(slot);
                    const label =
                      match.slots.length > 1
                        ? `${match.cardName} (${index + 1}/${match.slots.length})`
                        : match.cardName;
                    const setName = shown.printing.filter_data?.set_name;

                    return (
                      <figure
                        key={slot.id}
                        className={`deck-list-tile is-${status}`}
                      >
                        <div className="deck-list-art">
                          {shown.printing.image_uri ? (
                            <Image
                              className="card-art"
                              src={shown.printing.image_uri}
                              alt={shown.card.name}
                              width={488}
                              height={680}
                              unoptimized
                            />
                          ) : (
                            <span className="card-placeholder">
                              <span>{shown.card.name.slice(0, 1)}</span>
                            </span>
                          )}
                          <span className="deck-list-badge">
                            {status === "assign" && "Will be assigned"}
                            {status === "move" &&
                              `Moves from ${binderNames.get(selected?.binderId ?? -1) ?? "binder"}`}
                            {status === "in-binder" && "Already in binder"}
                            {status === "skip" && "Not assigned"}
                          </span>
                        </div>
                        <figcaption>
                          <strong title={label}>{label}</strong>
                          <small>
                            {typeof setName === "string"
                              ? setName
                              : shown.printing.set_code.toUpperCase()}{" "}
                            · #{shown.printing.collector_number}
                          </small>
                          <select
                            aria-label={`Version for ${label}`}
                            value={selectedKey}
                            disabled={busy}
                            onChange={(event) =>
                              setSelections((current) => ({
                                ...current,
                                [slot.id]: event.target.value,
                              }))
                            }
                          >
                            {slot.versions.map((version) => {
                              const usedElsewhere =
                                (selectionCounts.get(version.key) ?? 0) -
                                (version.key === selectedKey ? 1 : 0);
                              const available =
                                version.copyIds.length - usedElsewhere;
                              return (
                                <option
                                  key={version.key}
                                  value={version.key}
                                  disabled={available <= 0}
                                >
                                  {describeVersion(version, available)}
                                </option>
                              );
                            })}
                            <option value="">Don’t assign</option>
                          </select>
                        </figcaption>
                      </figure>
                    );
                  })
                )}
              </div>
            )}

            {missingMatches.length > 0 && (
              <div className="deck-list-missing">
                <span>Not in your collection</span>
                <ul>
                  {missingMatches.map((match) => (
                    <li
                      key={`${match.line.name}|${match.line.setCode}|${match.line.collectorNumber}`}
                    >
                      {match.missing}× {match.cardName}
                      {match.slots.length > 0 &&
                        ` (you own ${match.slots.length} of ${match.line.quantity})`}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {error && <p className="inline-error">{error}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setMatches(null)}
                disabled={busy}
              >
                Back
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={handleAssign}
                disabled={busy || assignCount === 0}
              >
                {busy
                  ? "Assigning..."
                  : assignCount === 0
                    ? "Nothing to assign"
                    : `Assign ${assignCount} ${assignCount === 1 ? "copy" : "copies"}`}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
