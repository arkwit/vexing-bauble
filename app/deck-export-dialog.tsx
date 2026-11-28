"use client";

import { useMemo, useRef, useState } from "react";
import type { DeckView } from "./actions";
import Modal from "./components/modal";
import {
  DECK_TEXT_FORMATS,
  deckFileName,
  deckListText,
  type DeckTextFormat,
} from "./deck-export";
import { saveFile } from "./save-file";

type DeckExportDialogProps = {
  deck: DeckView;
  onClose: () => void;
};

/** The deck list as text, to copy or download. */
export default function DeckExportDialog({ deck, onClose }: DeckExportDialogProps) {
  const [format, setFormat] = useState<DeckTextFormat>("printings");
  const [status, setStatus] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  const text = useMemo(() => deckListText(deck, format), [deck, format]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied to the clipboard.");
    } catch {
      textRef.current?.select();
      setStatus("The browser did not allow copying. The text is selected: press Ctrl+C.");
    }
  }

  return (
    <Modal
      className="import-modal deck-export-modal"
      titleId="deck-export-title"
      eyebrow={`DECK LIST OF ${deck.name.toUpperCase()}`}
      title="Export the list"
      onClose={onClose}
    >
      <fieldset className="choice-list">
        <legend>Format</legend>
        {DECK_TEXT_FORMATS.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name="deck-text-format"
              checked={format === option.value}
              onChange={() => {
                setFormat(option.value);
                setStatus("");
              }}
            />
            <span>
              <strong>{option.label}</strong>
              <small>{option.help}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>Text</span>
        <textarea
          ref={textRef}
          className="deck-list-input"
          rows={12}
          readOnly
          value={text}
          onFocus={(event) => event.target.select()}
        />
      </label>
      {status && (
        <p className="import-section-help" role="status">
          {status}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            saveFile(new Blob([text], { type: "text/plain;charset=utf-8" }), deckFileName(deck.name))
          }
        >
          Download .txt
        </button>
        <button type="button" className="primary-button" onClick={() => void copy()}>
          Copy
        </button>
      </div>
    </Modal>
  );
}
