"use client";

import { APP_LOCALE } from "./locale";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import {
  createDeckFromList,
  getCardPrintings,
  importManaBoxCollection,
  resolveCards,
  type Location,
} from "./actions";
import CatalogCardPicker from "./catalog-card-picker";
import { CardImage, CardPlaceholder } from "./components/card-image";
import Modal from "./components/modal";
import { checkableLines, MAX_LINES, type InvalidLine } from "./deck-editor";
import { readDeckList, type DeckListCategory } from "./deck-list";
import {
  applySet,
  applyToAll,
  availableFinishes,
  buildRows,
  cardFromMatch,
  CONDITIONS,
  copyValue,
  deckFromList,
  effectiveFinish,
  FINISHES,
  fromCatalog,
  hasCommander,
  importPayload,
  LANGUAGES,
  MAX_QUANTITY,
  ownedCounts,
  printingLabel,
  rowIssues,
  skipReason,
  type Finish,
  type ListPrinting,
  type ListRow,
  type PrintingNote,
  type RowIssue,
} from "./list-import";

type ListImportDialogProps = {
  collection: Card[];
  locations: Location[];
  /** Preselected target: the storage location whose page is open. */
  initialLocationId: number | null;
  /** Reloads copies and locations (a new deck is a location). */
  refreshCollection: () => Promise<unknown>;
  onClose: () => void;
  onImported: (message: string) => void;
  /** "Create a deck from this list" made one (AP 7.2). */
  onDeckCreated: (deckId: number, message: string) => void;
};

const PLACEHOLDER = `1 Sol Ring (C21) 263
1 Arcane Signet (C21) 236
1 Commander's Sphere (C21) 241 *F*
4 Lightning Bolt`;

const ISSUE_TEXT: Record<RowIssue, string> = {
  card: "find the card",
  printing: "choose a printing",
  finish: "choose a finish this printing has",
  language: "choose a language",
  condition: "choose a condition",
  quantity: `enter 1 to ${MAX_QUANTITY} copies`,
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? one : many}`;
}

function euros(value: number) {
  return value.toLocaleString(APP_LOCALE, { style: "currency", currency: "EUR" });
}

function noteText(note: PrintingNote, hasPrinting: boolean) {
  switch (note.kind) {
    case "no-set":
      return "The list names no set.";
    case "missing":
      return `${note.setCode.toUpperCase()}${note.collectorNumber ? ` #${note.collectorNumber}` : ""} is not in the catalog.`;
    case "ambiguous":
      return `${note.setCode.toUpperCase()} has this card more than once.`;
    case "not-in-set":
      return `Not in ${note.setCode.toUpperCase()}${hasPrinting ? "; its printing is kept" : ""}.`;
    case "several-in-set":
      return `${note.setCode.toUpperCase()} has this card more than once.`;
  }
}

/** The value shared by all rows, or "" if they differ. */
function common(rows: ListRow[], value: (row: ListRow) => string | null) {
  const values = new Set(rows.map((row) => value(row) ?? ""));
  return values.size === 1 ? [...values][0] : "";
}

/** The printing of a row, and the card's other printings to choose from. */
function PrintingChooser({
  row,
  onChange,
}: {
  row: ListRow;
  onChange: (printing: ListPrinting) => void;
}) {
  const [printings, setPrintings] = useState<ListPrinting[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    if (!row.card) {
      return;
    }
    setLoading(true);
    setError("");
    try {
      const found = await getCardPrintings(row.card.oracleId);
      setPrintings(found.flatMap((card) => fromCatalog(card) ?? []));
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  if (printings) {
    return (
      <select
        className="list-import-printing-select"
        aria-label={`Printing of ${row.card?.name ?? row.line.name}`}
        value={row.printing ? String(row.printing.id) : ""}
        onChange={(event) => {
          const chosen = printings.find((printing) => String(printing.id) === event.target.value);
          if (chosen) {
            onChange(chosen);
          }
        }}
      >
        {!row.printing && (
          <option value="" disabled>
            Choose a printing…
          </option>
        )}
        {printings.map((printing) => (
          <option key={printing.id} value={printing.id}>
            {printingLabel(printing)} · {printing.setName ?? ""}
          </option>
        ))}
      </select>
    );
  }

  return (
    <span className="list-import-printing">
      {row.printing && (
        <span title={row.printing.setName ?? undefined}>{printingLabel(row.printing)}</span>
      )}
      <button
        type="button"
        className={row.printing ? "text-button" : "secondary-button list-import-choose"}
        onClick={() => void load()}
        disabled={loading || !row.card}
      >
        {loading ? "Loading…" : row.printing ? "Change" : "Choose printing"}
      </button>
      {error && <small className="inline-error">{error}</small>}
    </span>
  );
}

/** Pastes a list (e.g. a precon's) and adds its cards as new copies, after
 * every line has its printing, finish, language and condition. */
export default function ListImportDialog({
  collection,
  locations,
  initialLocationId,
  refreshCollection,
  onClose,
  onImported,
  onDeckCreated,
}: ListImportDialogProps) {
  const storage = locations.filter((location) => location.kind === "storage");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [invalid, setInvalid] = useState<InvalidLine[]>([]);
  const [listCategories, setListCategories] = useState<DeckListCategory[]>([]);
  const [asDeck, setAsDeck] = useState(false);
  const [deckName, setDeckName] = useState("");
  const [deckFormat, setDeckFormat] = useState("");
  const [setCode, setSetCode] = useState("");
  const [setMessage, setSetMessage] = useState("");
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [locationId, setLocationId] = useState(
    initialLocationId !== null && storage.some((location) => location.id === initialLocationId)
      ? String(initialLocationId)
      : ""
  );
  const [purchaseDate, setPurchaseDate] = useState("");
  const [totalPrice, setTotalPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);

  // A refusal (e.g. a deck name in use) shows at the end of a long list,
  // behind the buttons; bring it into view.
  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [error]);

  const owned = useMemo(() => ownedCounts(collection), [collection]);
  const selected = rows?.filter((row) => row.selected) ?? [];
  const incomplete = selected.filter((row) => rowIssues(row).length > 0);
  const copies = selected.reduce((total, row) => total + row.quantity, 0);
  const value = selected.reduce((total, row) => total + (copyValue(row) ?? 0) * row.quantity, 0);
  const priceText = totalPrice.trim().replace(",", ".");
  const totalPriceCents = priceText ? Math.round(Number(priceText) * 100) : null;
  const priceInvalid =
    totalPriceCents !== null && (!Number.isFinite(totalPriceCents) || totalPriceCents < 0);
  const shown = rows?.filter((row) => !onlyIncomplete || rowIssues(row).length > 0) ?? [];
  // The deck list holds every line with a card, the ones left out too.
  const listedCards = rows?.reduce((total, row) => total + (row.card ? row.quantity : 0), 0) ?? 0;
  const deckNameMissing = asDeck && !deckName.trim();

  function updateRow(id: string, change: Partial<ListRow>) {
    setRows((current) => current?.map((row) => (row.id === id ? { ...row, ...change } : row)) ?? null);
  }

  async function check(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const list = readDeckList(text);
    if (list.lines.length === 0) {
      setError("Paste at least one card, for example “1 Sol Ring (C21) 263”.");
      return;
    }
    if (list.lines.length > MAX_LINES) {
      setError(
        `The list has ${list.lines.length.toLocaleString(APP_LOCALE)} different lines; at most ${MAX_LINES.toLocaleString(APP_LOCALE)} can be added at once.`
      );
      return;
    }
    const { valid, invalid: leftOut } = checkableLines(list.lines);
    setBusy(true);
    setError("");
    try {
      const matches = valid.length
        ? await resolveCards(
            valid.map((line) => ({
              name: line.name,
              set_code: line.setCode,
              collector_number: line.collectorNumber,
            })),
            { strict: true }
          )
        : [];
      setRows(buildRows(valid, matches));
      setInvalid(leftOut);
      setListCategories(list.categories);
      if (!deckFormat && hasCommander(list.categories)) {
        setDeckFormat("Commander");
      }
      setSetMessage("");
      setOnlyIncomplete(false);
    } catch (checkError) {
      setError(getErrorMessage(checkError));
    } finally {
      setBusy(false);
    }
  }

  async function applySetToAll() {
    const code = setCode.trim();
    if (!rows || !code) {
      return;
    }
    const withCard = rows.filter((row) => row.card);
    setBusy(true);
    setError("");
    try {
      const matches = withCard.length
        ? await resolveCards(
            withCard.map((row) => ({ name: row.card!.name, set_code: code, collector_number: null })),
            { strict: true }
          )
        : [];
      const byRow = new Map(withCard.map((row, index) => [row.id, matches[index]]));
      const updated = applySet(rows, code, rows.map((row) => byRow.get(row.id) ?? null));
      setRows(updated);
      const inSet = updated.filter(
        (row) => row.card && row.printing?.setCode.toLocaleLowerCase() === code.toLocaleLowerCase()
      ).length;
      const kept = updated.filter((row) => row.printingNote?.kind === "not-in-set").length;
      const several = updated.filter((row) => row.printingNote?.kind === "several-in-set").length;
      setSetMessage(
        [
          `${plural(inSet, "line is", "lines are")} now from ${code.toUpperCase()}.`,
          kept === 1
            ? "1 card is not in it and keeps its printing."
            : kept
              ? `${kept.toLocaleString(APP_LOCALE)} cards are not in it and keep their printing.`
              : "",
          several
            ? `${plural(several, "card is", "cards are")} in it more than once: choose the printing in ${several === 1 ? "that line" : "those lines"}.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
      );
    } catch (applyError) {
      setError(getErrorMessage(applyError));
    } finally {
      setBusy(false);
    }
  }

  /** The card only: its printing is chosen next, not taken from the search. */
  async function pickCard(row: ListRow, result: ScryfallCard) {
    const [match] = await resolveCards(
      [{ name: result.name, set_code: null, collector_number: null }],
      { strict: true }
    );
    if (!match?.card) {
      throw new Error(`${result.name} is not in the local catalog.`);
    }
    updateRow(row.id, {
      card: cardFromMatch(match),
      printing: null,
      printingNote: null,
      finish: null,
    });
  }

  async function runImport() {
    if (!rows) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (asDeck) {
        const result = await createDeckFromList(
          deckFromList(rows, listCategories, {
            name: deckName,
            format: deckFormat,
            homeLocationId: locationId ? Number(locationId) : null,
            purchaseDate,
            totalPriceCents,
          })
        );
        await refreshCollection();
        onDeckCreated(result.deck.id, `${result.message}. You can undo it in History.`);
        return;
      }
      const payload = importPayload(rows, {
        locationId: locationId ? Number(locationId) : null,
        purchaseDate,
        totalPriceCents,
      });
      const result = await importManaBoxCollection(payload, undefined, "list");
      await refreshCollection();
      onImported(`${result.message} You can undo it in History.`);
    } catch (importError) {
      setError(getErrorMessage(importError));
      await refreshCollection().catch(() => undefined);
      setBusy(false);
    }
  }

  return (
    <Modal
      className="import-modal list-import-modal"
      titleId="list-import-title"
      eyebrow="ADD CARDS"
      title="Add from a list"
      busy={busy}
      onClose={onClose}
    >
      {rows === null ? (
        <form className="deck-list-form" onSubmit={check}>
          <p className="import-description">
            Paste a list, for example a precon’s deck list from Moxfield or
            Archidekt. Every line becomes new copies. Nothing is guessed: before
            adding, each line needs its printing, language and condition, which
            you can choose for all lines at once or line by line.
          </p>
          <label className="field">
            <span>Card list</span>
            <textarea
              className="deck-list-input"
              rows={14}
              placeholder={PLACEHOLDER}
              value={text}
              onChange={(event) => setText(event.target.value)}
              autoFocus
            />
          </label>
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
              <strong>{plural(copies, "copy", "copies")}</strong> in{" "}
              {plural(selected.length, "line", "lines")}
            </span>
            {value > 0 && (
              <span>
                <strong>{euros(value)}</strong> market value
              </span>
            )}
            {rows.length > selected.length && (
              <span>
                <strong>{rows.length - selected.length}</strong> left out
              </span>
            )}
            {incomplete.length > 0 && (
              <span className="deck-import-warning">
                <strong>{incomplete.length}</strong>{" "}
                {incomplete.length === 1 ? "line needs" : "lines need"} something
              </span>
            )}
          </div>

          {invalid.length > 0 && (
            <div className="deck-list-missing">
              <span>Lines that cannot be added; left out</span>
              <ul>
                {invalid.map(({ line, reason }, index) => (
                  <li key={index}>
                    {line.quantity.toLocaleString(APP_LOCALE)}×{" "}
                    {line.name.length > 60 ? `${line.name.slice(0, 60)}…` : line.name} ({reason})
                  </li>
                ))}
              </ul>
            </div>
          )}

          <fieldset className="list-import-all" disabled={busy}>
            <legend>For all lines</legend>
            <div className="list-import-set">
              <label className="field">
                <span>Set</span>
                <input
                  value={setCode}
                  placeholder="e.g. C21"
                  maxLength={10}
                  onChange={(event) => setSetCode(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void applySetToAll();
                    }
                  }}
                />
              </label>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void applySetToAll()}
                disabled={!setCode.trim()}
              >
                Apply
              </button>
            </div>
            <label className="field">
              <span>Language</span>
              <select
                value={common(rows, (row) => row.language)}
                onChange={(event) => setRows(applyToAll(rows, "language", event.target.value))}
              >
                <option value="" disabled>
                  Choose…
                </option>
                {LANGUAGES.map((language) => (
                  <option key={language}>{language}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Condition</span>
              <select
                value={common(rows, (row) => row.condition)}
                onChange={(event) => setRows(applyToAll(rows, "condition", event.target.value))}
              >
                <option value="" disabled>
                  Choose…
                </option>
                {CONDITIONS.map((condition) => (
                  <option key={condition}>{condition}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Finish</span>
              <select
                value={common(rows, (row) => row.finish) || "listed"}
                onChange={(event) =>
                  setRows(
                    applyToAll(rows, "finish", event.target.value === "listed" ? null : event.target.value)
                  )
                }
              >
                <option value="listed">As listed</option>
                {FINISHES.map((finish) => (
                  <option key={finish}>{finish}</option>
                ))}
              </select>
            </label>
          </fieldset>
          {setMessage && <p className="import-section-help list-import-set-message">{setMessage}</p>}

          <label className="list-import-filter">
            <input
              type="checkbox"
              checked={onlyIncomplete}
              onChange={(event) => setOnlyIncomplete(event.target.checked)}
            />
            Only lines that need something ({incomplete.length})
          </label>

          <ul className="list-import-rows">
            {shown.map((row) => {
              const issues = rowIssues(row);
              const finish = effectiveFinish(row);
              const skipped = skipReason(row.line, row.card);
              const ownedCount = row.card ? (owned.get(row.card.oracleId) ?? 0) : 0;
              const name = row.card?.name ?? row.line.name;
              return (
                <li
                  key={row.id}
                  className="list-import-row"
                  data-state={!row.selected ? "skipped" : issues.length ? "incomplete" : "complete"}
                >
                  <input
                    type="checkbox"
                    className="list-import-check"
                    aria-label={`Add ${name}`}
                    checked={row.selected}
                    disabled={busy}
                    onChange={(event) => updateRow(row.id, { selected: event.target.checked })}
                  />
                  <div className="list-import-thumb">
                    <CardImage
                      className="card-art"
                      src={row.printing?.smallImageUri ?? row.printing?.imageUri}
                      size="small"
                      loading="lazy"
                      alt={name}
                      fallback={<CardPlaceholder name={name} />}
                    />
                  </div>
                  <div className="list-import-main">
                    <strong>{name}</strong>
                    <small>
                      {row.line.categories.length > 0 && `${row.line.categories[0]} · `}
                      {ownedCount > 0 ? `${ownedCount} owned` : "not owned yet"}
                      {!row.selected && skipped && ` · ${skipped}, left out`}
                    </small>
                    {row.card ? (
                      <PrintingChooser
                        key={`${row.card.oracleId}`}
                        row={row}
                        onChange={(printing) => updateRow(row.id, { printing, printingNote: null })}
                      />
                    ) : (
                      <CatalogCardPicker
                        id={`list-import-card-${row.id}`}
                        label={`“${row.line.name}” is not in the card catalog`}
                        placeholder="Search the right card…"
                        collection={collection}
                        onPick={(result) => pickCard(row, result)}
                      />
                    )}
                    {row.printingNote &&
                      (!row.printing || row.printingNote.kind === "not-in-set") && (
                        <small className="list-import-note">
                          {noteText(row.printingNote, row.printing !== null)}
                        </small>
                      )}
                    {issues.length > 0 && (
                      <small className="list-import-issues">
                        To add it: {issues.map((issue) => ISSUE_TEXT[issue]).join(", ")}.
                      </small>
                    )}
                  </div>
                  <div className="list-import-fields">
                    <label>
                      <span>Copies</span>
                      <input
                        type="number"
                        min={1}
                        max={MAX_QUANTITY}
                        value={row.quantity}
                        disabled={busy}
                        onChange={(event) => updateRow(row.id, { quantity: Number(event.target.value) })}
                      />
                    </label>
                    <label>
                      <span>Finish</span>
                      <select
                        value={finish ?? ""}
                        disabled={busy}
                        onChange={(event) => updateRow(row.id, { finish: event.target.value as Finish })}
                      >
                        {!finish && (
                          <option value="" disabled>
                            Choose…
                          </option>
                        )}
                        {FINISHES.map((option) => (
                          <option
                            key={option}
                            disabled={!availableFinishes(row.printing).includes(option)}
                          >
                            {option}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Language</span>
                      <select
                        value={row.language ?? ""}
                        disabled={busy}
                        onChange={(event) => updateRow(row.id, { language: event.target.value })}
                      >
                        <option value="" disabled>
                          Choose…
                        </option>
                        {LANGUAGES.map((language) => (
                          <option key={language}>{language}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Condition</span>
                      <select
                        value={row.condition ?? ""}
                        disabled={busy}
                        onChange={(event) => updateRow(row.id, { condition: event.target.value })}
                      >
                        <option value="" disabled>
                          Choose…
                        </option>
                        {CONDITIONS.map((condition) => (
                          <option key={condition}>{condition}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </li>
              );
            })}
            {shown.length === 0 && (
              <li className="list-import-empty">Every line has what it needs.</li>
            )}
          </ul>

          <fieldset className="list-import-target" disabled={busy}>
            <legend>Where they go</legend>
            <label className="list-import-deck-option">
              <input
                type="checkbox"
                checked={asDeck}
                onChange={(event) => setAsDeck(event.target.checked)}
              />
              <span>
                <strong>Create a deck from this list</strong>
                <small>
                  The deck list gets all {plural(listedCards, "card", "cards")} of the list, in
                  its sections, the ones left out too; the copies go into the deck.
                </small>
              </span>
            </label>
            {asDeck && (
              <>
                <label className="field">
                  <span>Deck name</span>
                  <input
                    value={deckName}
                    maxLength={80}
                    placeholder="e.g. Dungeons of Death"
                    onChange={(event) => setDeckName(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Format</span>
                  <input
                    value={deckFormat}
                    maxLength={40}
                    placeholder="e.g. Commander"
                    onChange={(event) => setDeckFormat(event.target.value)}
                  />
                </label>
              </>
            )}
            <label className="field">
              <span>{asDeck ? "When taken apart, they go to" : "Location"}</span>
              <select value={locationId} onChange={(event) => setLocationId(event.target.value)}>
                <option value="">Unassigned</option>
                {storage.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Purchase date (optional)</span>
              <input
                type="date"
                value={purchaseDate}
                onChange={(event) => setPurchaseDate(event.target.value)}
              />
            </label>
            <label className="field">
              <span>Total price paid (optional)</span>
              <div className="input-prefix">
                <span>€</span>
                <input
                  inputMode="decimal"
                  value={totalPrice}
                  placeholder="e.g. 44.99"
                  onChange={(event) => setTotalPrice(event.target.value)}
                />
              </div>
            </label>
          </fieldset>
          <p className="import-section-help">
            {totalPriceCents !== null && !priceInvalid
              ? "The total is split over the copies by their market value."
              : "Without a total, each copy gets today’s market price as its purchase price, as with every import."}{" "}
            You can undo adding the cards in History.
          </p>

          {error && (
            <p ref={errorRef} className="inline-error list-import-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setRows(null)}
              disabled={busy}
            >
              Back
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void runImport()}
              disabled={
                busy ||
                (copies === 0 && !asDeck) ||
                incomplete.length > 0 ||
                priceInvalid ||
                deckNameMissing
              }
              title={
                incomplete.length > 0
                  ? `${plural(incomplete.length, "line needs", "lines need")} something first`
                  : deckNameMissing
                    ? "Name the deck first"
                    : undefined
              }
            >
              {busy
                ? "Adding..."
                : incomplete.length > 0
                  ? `${plural(incomplete.length, "line", "lines")} to complete`
                  : deckNameMissing
                    ? "Name the deck"
                    : asDeck
                      ? `Create the deck with ${plural(copies, "copy", "copies")}`
                      : `Add ${plural(copies, "copy", "copies")}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
