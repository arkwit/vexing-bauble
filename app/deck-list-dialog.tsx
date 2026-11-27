"use client";

import { useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { updateManyOwnedCopies, type Location } from "./actions";
import Modal from "./components/modal";
import VersionPicker, { type VersionTone } from "./components/version-picker";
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
  locations: Location[];
  initialLocationId: number | null;
  onClose: () => void;
  onAssigned: (copyCount: number, location: Location) => Promise<void>;
};

type SlotStatus = "assign" | "move" | "in-location" | "skip";

const STATUS_TONES: Record<SlotStatus, VersionTone> = {
  assign: "positive",
  move: "warning",
  "in-location": "neutral",
  skip: "inactive",
};

const PLACEHOLDER_LIST = `4 Lightning Bolt
1 Sol Ring (C21) 263
1x Scavenger Regent`;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export default function DeckListDialog({
  collection,
  locations,
  initialLocationId,
  onClose,
  onAssigned,
}: DeckListDialogProps) {
  const [listText, setListText] = useState("");
  const [locationId, setLocationId] = useState<number | null>(
    initialLocationId ?? locations[0]?.id ?? null
  );
  const [matches, setMatches] = useState<DeckListMatch[] | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const location = locations.find((candidate) => candidate.id === locationId) ?? null;
  const locationNames = useMemo(
    () => new Map(locations.map((candidate) => [candidate.id, candidate.name])),
    [locations]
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
    if (locationId === null) {
      return;
    }
    const lines = parseDeckList(listText);
    if (lines.length === 0) {
      setError("Paste at least one card, for example “4 Lightning Bolt”.");
      return;
    }
    const result = matchDeckList(lines, collection, locationId);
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
    if (!matches || !location) {
      return;
    }
    const copyIds = copyIdsToAssign(matches, selections, location.id);
    if (copyIds.length === 0) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      await updateManyOwnedCopies(copyIds, { location_id: location.id });
      await onAssigned(copyIds.length, location);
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
    if (version.locationId === locationId) {
      return "in-location";
    }
    return version.locationId === null ? "assign" : "move";
  }

  // Short enough to stay readable in the closed menu: defaults (nonfoil,
  // English, unassigned) are left out.
  function describeVersion(version: CardVersion, available: number) {
    const location =
      version.locationId === null
        ? null
        : version.locationId === locationId
          ? "in this location"
          : `in ${locationNames.get(version.locationId) ?? "another location"}`;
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
    { assign: 0, move: 0, "in-location": 0, skip: 0 }
  );
  const assignCount = statusCounts.assign + statusCounts.move;
  const missingMatches = matches?.filter((match) => match.missing > 0) ?? [];
  const missingTotal = missingMatches.reduce(
    (total, match) => total + match.missing,
    0
  );

  return (
    <Modal
      className="deck-list-modal"
      titleId="deck-list-title"
      eyebrow="FILL A LOCATION FROM A LIST"
      title="Assign deck list"
      busy={busy}
      onClose={onClose}
    >
      {matches === null || location === null ? (
        <form className="deck-list-form" onSubmit={handleFindCards}>
          <p className="import-description">
            Paste a deck or card list. Matching copies from your collection
            are shown next, where you can pick which version goes into the
            location before anything is changed.
          </p>
          {locations.length === 0 ? (
            <p className="inline-error">
              You have no locations yet. Create one with Manage locations first.
            </p>
          ) : (
            <label className="field">
              <span>Location</span>
              <select
                value={locationId ?? ""}
                onChange={(event) => setLocationId(Number(event.target.value))}
              >
                {locations.map((candidate) => (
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
              disabled={!listText.trim() || locationId === null}
            >
              Find cards
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="import-description">
            Choose the version for each card going into{" "}
            <strong>{location.name}</strong>. Copies in other locations are only
            moved if you pick them.
          </p>
          <div className="deck-list-summary">
            <span>
              <strong>{assignCount}</strong> to assign
            </span>
            {statusCounts.move > 0 && (
              <span>
                <strong>{statusCounts.move}</strong> moved from other locations
              </span>
            )}
            <span>
              <strong>{statusCounts["in-location"]}</strong> already in location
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
            <div className="version-picker-grid">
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
                  const options = slot.versions.map((version) => {
                    const usedElsewhere =
                      (selectionCounts.get(version.key) ?? 0) -
                      (version.key === selectedKey ? 1 : 0);
                    const available = version.copyIds.length - usedElsewhere;
                    return {
                      value: version.key,
                      label: describeVersion(version, available),
                      disabled: available <= 0,
                    };
                  });

                  return (
                    <VersionPicker
                      key={slot.id}
                      label={label}
                      cardName={shown.card.name}
                      imageUri={shown.printing.image_uri}
                      detail={`${
                        typeof setName === "string"
                          ? setName
                          : shown.printing.set_code.toUpperCase()
                      } · #${shown.printing.collector_number}`}
                      tone={STATUS_TONES[status]}
                      badge={
                        status === "assign"
                          ? "Will be assigned"
                          : status === "move"
                            ? `Moves from ${locationNames.get(selected?.locationId ?? -1) ?? "location"}`
                            : status === "in-location"
                              ? "Already in location"
                              : "Not assigned"
                      }
                      options={[...options, { value: "", label: "Don’t assign" }]}
                      value={selectedKey}
                      disabled={busy}
                      onChange={(value) =>
                        setSelections((current) => ({
                          ...current,
                          [slot.id]: value,
                        }))
                      }
                    />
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
    </Modal>
  );
}
