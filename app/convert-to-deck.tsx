"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import { convertLocationToDeck, type Location } from "./actions";

type ConvertToDeckProps = {
  location: Location;
  locations: Location[];
  /** Copies in the location; they become the deck list. */
  copyCount: number;
  disabled: boolean;
  onConverted: (deck: Location) => void;
};

/** "Turn into a deck" for a storage location, in the location editor. */
export default function ConvertToDeck({
  location,
  locations,
  copyCount,
  disabled,
  onConverted,
}: ConvertToDeckProps) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState("");
  const [homeId, setHomeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Homes are storage locations: not decks, not loans.
  const homes = locations.filter(
    (candidate) => candidate.kind === "storage" && candidate.id !== location.id
  );

  async function convert() {
    setBusy(true);
    setError("");
    try {
      onConverted(
        await convertLocationToDeck(location.id, {
          format: format.trim() || null,
          home_location_id: homeId ? Number(homeId) : null,
        })
      );
    } catch (convertError) {
      setError(convertError instanceof Error ? convertError.message : String(convertError));
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="convert-deck">
        <div className="location-editor-section-heading">
          <strong>Is this a deck?</strong>
          <span>
            Turn it into a deck: its {copyCount.toLocaleString(APP_LOCALE)}{" "}
            {copyCount === 1 ? "copy becomes" : "copies become"} the deck list
            and stay where they are.
          </span>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setOpen(true)}
          disabled={disabled}
        >
          Turn into a deck...
        </button>
      </div>
    );
  }

  return (
    <div className="convert-deck open">
      <div className="location-editor-section-heading">
        <strong>Turn {location.name} into a deck</strong>
        <span>
          Its {copyCount.toLocaleString(APP_LOCALE)}{" "}
          {copyCount === 1 ? "copy becomes" : "copies become"} the deck list,
          one entry per card and printing. Nothing moves. You can undo this in
          History.
        </span>
      </div>
      <div className="convert-deck-fields">
        <label className="field">
          <span>Format</span>
          <input
            type="text"
            maxLength={40}
            placeholder="e.g. Commander"
            value={format}
            onChange={(event) => setFormat(event.target.value)}
          />
        </label>
        <label className="field">
          <span>When taken apart, its cards go to</span>
          <select value={homeId} onChange={(event) => setHomeId(event.target.value)}>
            <option value="">No location (Unassigned)</option>
            {homes.map((home) => (
              <option key={home.id} value={home.id}>
                {home.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="location-edit-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => void convert()}
          disabled={disabled || busy}
        >
          {busy ? "Turning into a deck..." : "Turn into a deck"}
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setOpen(false)}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
