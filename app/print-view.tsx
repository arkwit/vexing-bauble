"use client";

import { APP_LOCALE } from "./locale";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Card } from "@/types/card";
import type { ScryfallCard } from "@/types/scryfall";
import {
  addProxiesToDeck,
  chooseProxyPrintings,
  getCardPrintings,
  getProxyCards,
  resolveCards,
  type ProxyCard,
  type ProxyFace,
} from "./actions";
import { readStored, store, useStored } from "./browser-store";
import { deckProxyItems, readPrintSource } from "./print-jobs";
import {
  inParts,
  PREVIOUS_LIST_KEY,
  PRINT_LIST_KEY,
  PRINT_SOURCE_KEY,
  updatePrintList,
} from "./print-list";
import CatalogCardPicker from "./catalog-card-picker";
import { CardImage, CardPlaceholder } from "./components/card-image";
import { readDeckList } from "./deck-list";
import {
  addToPrintList,
  CARD,
  MAX_QUANTITY,
  maxGap,
  PAPERS,
  printFaces,
  readPrintList,
  sheetLayout,
  sheets,
  type Paper,
  type PrintItem,
  type SheetLayout,
} from "./print-sheet";

const SETTINGS_KEY = "vexing-bauble:print-settings";

interface PrintSettings {
  paper: Paper["key"];
  gap: number;
  marks: boolean;
}

function readSettings(stored: string | null): PrintSettings {
  try {
    const value = stored ? JSON.parse(stored) : {};
    return {
      paper: value?.paper === "letter" ? "letter" : "a4",
      gap: typeof value?.gap === "number" && value.gap >= 0 ? value.gap : 0,
      marks: value?.marks !== false,
    };
  } catch {
    return { paper: "a4", gap: 0, marks: true };
  }
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? one : many}`;

type SheetProps = {
  paper: Paper;
  layout: SheetLayout;
  faces: ProxyFace[];
  marks: boolean;
  /** Print size images, each telling once it is loaded or failed. */
  forPrint?: { onSettled: () => void };
};

/** One page at its real size, in millimetres. */
function Sheet({ paper, layout, faces, marks, forPrint }: SheetProps) {
  return (
    <div
      className="print-page"
      style={{ width: `${paper.width}mm`, height: `${paper.height - 0.5}mm` }}
    >
      {faces.map((face, index) => {
        const style = { left: `${layout.slots[index].x}mm`, top: `${layout.slots[index].y}mm` };
        return forPrint ? (
          <Image
            key={index}
            className="print-card"
            src={face.image_uri}
            alt={face.name}
            width={745}
            height={1040}
            style={style}
            loading="eager"
            unoptimized
            onLoad={forPrint.onSettled}
            onError={(event) => {
              const image = event.currentTarget;
              // Without the print size, the screen size is better than nothing.
              if (image.src !== face.preview_uri) {
                image.src = face.preview_uri;
              } else {
                forPrint.onSettled();
              }
            }}
          />
        ) : (
          <CardImage
            key={index}
            className="print-card"
            src={face.preview_uri}
            alt={face.name}
            loading="lazy"
            style={style}
          />
        );
      })}
      {marks && (
        <svg
          className="print-marks"
          viewBox={`0 0 ${paper.width} ${paper.height}`}
          style={{ height: `${paper.height}mm` }}
          aria-hidden="true"
        >
          {layout.marks.map((mark, index) => (
            <line key={index} {...mark} />
          ))}
        </svg>
      )}
    </div>
  );
}

/** A frame the size of a real card and two 100 mm rulers, to check that the
 * printer keeps the size. */
function TestSheet({ paper, layout }: { paper: Paper; layout: SheetLayout }) {
  const { x, y } = layout.slots[0];
  const rulerY = y + CARD.height + 12;
  const rulerX = x + CARD.width + 40;
  const ticks = Array.from({ length: 101 }, (_, mm) => mm);
  const tick = (mm: number) => (mm % 10 === 0 ? 4 : mm % 5 === 0 ? 2.5 : 1.5);
  return (
    <div
      className="print-page"
      style={{ width: `${paper.width}mm`, height: `${paper.height - 0.5}mm` }}
    >
      <svg
        className="print-test"
        viewBox={`0 0 ${paper.width} ${paper.height}`}
        style={{ height: `${paper.height}mm` }}
        aria-label="Test page"
      >
        <rect x={x} y={y} width={CARD.width} height={CARD.height} />
        <text x={x + CARD.width / 2} y={y + 36} textAnchor="middle" fontSize="6">
          63 × 88 mm
        </text>
        <text x={x + CARD.width / 2} y={y + 46} textAnchor="middle" fontSize="3">
          A real card laid on this frame
        </text>
        <text x={x + CARD.width / 2} y={y + 50} textAnchor="middle" fontSize="3">
          should cover it exactly.
        </text>
        <g>
          <line x1={x} y1={rulerY} x2={x + 100} y2={rulerY} />
          {ticks.map((mm) => (
            <line key={mm} x1={x + mm} y1={rulerY} x2={x + mm} y2={rulerY + tick(mm)} />
          ))}
          {ticks
            .filter((mm) => mm % 10 === 0)
            .map((mm) => (
              <text key={mm} x={x + mm} y={rulerY + 8} textAnchor="middle" fontSize="2.8">
                {mm}
              </text>
            ))}
        </g>
        <g>
          <line x1={rulerX} y1={y} x2={rulerX} y2={y + 100} />
          {ticks.map((mm) => (
            <line key={mm} x1={rulerX} y1={y + mm} x2={rulerX + tick(mm)} y2={y + mm} />
          ))}
          {ticks
            .filter((mm) => mm % 10 === 0)
            .map((mm) => (
              <text key={mm} x={rulerX + 6} y={y + mm + 1} fontSize="2.8">
                {mm}
              </text>
            ))}
        </g>
        <text x={x} y={rulerY + 18} fontSize="3.5">
          {`Vexing Bauble test page · ${paper.label} · both rulers 100 mm.`}
        </text>
        <text x={x} y={rulerY + 24} fontSize="3.5">
          Too small or too large? Print at 100 % (“Actual size”), not “Fit to page”.
        </text>
      </svg>
    </div>
  );
}

/** A print as started: what it prints stays as it was, whatever changes on
 * the page meanwhile. */
interface PrintJob {
  kind: "cards" | "test";
  /** Loading the print images, then waiting for the print dialog. */
  phase: "loading" | "printing";
  paper: Paper;
  layout: SheetLayout;
  marks: boolean;
  pages: ProxyFace[][];
}

type PrintViewProps = {
  collection: Card[];
  /** Reloads copies and locations once proxies went into a deck. */
  onCopiesChanged: () => Promise<unknown>;
};

/** Proxies to print at their real size (AP 5.1), sent from a deck, the
 * conflicts page or the collection (AP 5.2). The list and settings stay in
 * this browser. */
export default function PrintView({ collection, onCopiesChanged }: PrintViewProps) {
  const storedList = useStored(PRINT_LIST_KEY);
  const storedPrevious = useStored(PREVIOUS_LIST_KEY);
  const storedSource = useStored(PRINT_SOURCE_KEY);
  const storedSettings = useStored(SETTINGS_KEY);
  const items = useMemo(() => readPrintList(storedList), [storedList]);
  const previous = useMemo(() => readPrintList(storedPrevious), [storedPrevious]);
  const source = useMemo(() => readPrintSource(storedSource), [storedSource]);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyError, setProxyError] = useState("");
  const settings = useMemo(() => readSettings(storedSettings), [storedSettings]);
  const paper = PAPERS[settings.paper];
  const gap = Math.min(settings.gap, maxGap(paper));
  const layout = useMemo(() => sheetLayout(paper, gap), [paper, gap]);

  const [cards, setCards] = useState<ReadonlyMap<number, ProxyCard>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const requested = useRef(new Set<number>());
  const [notice, setNotice] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [listText, setListText] = useState("");
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [choosing, setChoosing] = useState<number | null>(null);
  const [printings, setPrintings] = useState<ReadonlyMap<string, ScryfallCard[]>>(new Map());
  const [job, setJob] = useState<PrintJob | null>(null);
  const [settled, setSettled] = useState(0);

  // What to print for each card on the list, loaded once per printing.
  useEffect(() => {
    const wanted = [...new Set(items.map((item) => item.printing_id))].filter(
      (id) => !requested.current.has(id)
    );
    if (wanted.length === 0) {
      return;
    }
    for (const id of wanted) {
      requested.current.add(id);
    }
    Promise.all(inParts(wanted).map((part) => getProxyCards(part))).then(
      (parts) => {
        const found = parts.flat();
        setLoadError("");
        setCards((current) => new Map([...current, ...found.map((card) => [card.printing_id, card] as const)]));
        const foundIds = new Set(found.map((card) => card.printing_id));
        setGone((current) => new Set([...current, ...wanted.filter((id) => !foundIds.has(id))]));
      },
      (error) => {
        for (const id of wanted) {
          requested.current.delete(id);
        }
        setLoadError(getErrorMessage(error));
      }
    );
  }, [items, retry]);

  const faces = useMemo(() => printFaces(items, cards), [items, cards]);
  const pages = useMemo(() => sheets(faces), [faces]);
  const copies = items.reduce((total, item) => total + item.quantity, 0);
  const loading = items.some((item) => !cards.has(item.printing_id) && !gone.has(item.printing_id));
  const toPrint = job?.kind === "cards" ? job.pages.flat().length : 0;
  const phase = job?.phase ?? null;
  // What would go into the deck the list came from.
  const proxyItems = useMemo(
    () => (source?.kind === "deck" ? deckProxyItems(source.sent, items, cards) : []),
    [source, items, cards]
  );
  const proxyCount = proxyItems.reduce((total, item) => total + item.quantity, 0);

  // Print once every image is in: the browser would print blanks otherwise.
  useEffect(() => {
    if (phase !== "loading" || settled < toPrint) {
      return;
    }
    const frame = window.requestAnimationFrame(() =>
      setJob((current) => current && { ...current, phase: "printing" })
    );
    return () => window.cancelAnimationFrame(frame);
  }, [phase, settled, toPrint]);

  // The pages stay until the print dialog has closed: some browsers return
  // from print() at once and take the page afterwards.
  useEffect(() => {
    if (phase !== "printing") {
      return;
    }
    const done = () => {
      setJob(null);
      setSettled(0);
    };
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [phase]);

  function saveSettings(change: Partial<PrintSettings>) {
    store(SETTINGS_KEY, JSON.stringify({ ...settings, ...change }));
  }

  async function addCard(result: ScryfallCard) {
    // By the card, not its name: the printing you own most copies of, else
    // the latest to play with.
    const [printingId] = result.oracle_id
      ? await chooseProxyPrintings([{ oracle_id: result.oracle_id }])
      : [null];
    if (printingId === null || printingId === undefined) {
      throw new Error(`${result.name} has no printing in the catalog.`);
    }
    updatePrintList((current) => addToPrintList(current, [{ printing_id: printingId, quantity: 1 }]));
    setNotice(`Added ${result.name}.`);
  }

  async function addList() {
    const lines = readDeckList(listText).lines;
    if (lines.length === 0) {
      setListError("There are no cards in the list.");
      return;
    }
    setListBusy(true);
    setListError("");
    try {
      const matches: Awaited<ReturnType<typeof resolveCards>> = [];
      for (const part of inParts(lines)) {
        matches.push(
          ...(await resolveCards(
            part.map((line) => ({
              name: line.name,
              set_code: line.setCode,
              collector_number: line.collectorNumber,
            }))
          ))
        );
      }
      const added: PrintItem[] = [];
      const unknown: string[] = [];
      matches.forEach((match, index) => {
        if (match.printing) {
          added.push({ printing_id: match.printing.id, quantity: lines[index].quantity });
        } else {
          unknown.push(lines[index].name);
        }
      });
      updatePrintList((current) => addToPrintList(current, added));
      const count = added.reduce((total, item) => total + item.quantity, 0);
      setNotice(`Added ${plural(count, "card")}.`);
      if (unknown.length > 0) {
        setListError(`Not found in the catalog: ${unknown.join(", ")}.`);
        setListText(
          lines
            .filter((line) => unknown.includes(line.name))
            .map((line) => `${line.quantity} ${line.name}`)
            .join("\n")
        );
      } else {
        setListText("");
        setListOpen(false);
      }
    } catch (error) {
      setListError(getErrorMessage(error));
    } finally {
      setListBusy(false);
    }
  }

  function setQuantity(printingId: number, quantity: number) {
    if (!Number.isFinite(quantity)) {
      return;
    }
    const clamped = Math.min(MAX_QUANTITY, Math.max(1, Math.round(quantity)));
    updatePrintList((current) =>
      current.map((item) => (item.printing_id === printingId ? { ...item, quantity: clamped } : item))
    );
  }

  function remove(printingId: number) {
    updatePrintList((current) => current.filter((item) => item.printing_id !== printingId));
  }

  function choosePrinting(card: ProxyCard) {
    setChoosing(card.printing_id);
    if (!printings.has(card.oracle_id)) {
      getCardPrintings(card.oracle_id).then(
        (all) => setPrintings((current) => new Map([...current, [card.oracle_id, all]])),
        (error) => {
          setChoosing(null);
          setNotice(getErrorMessage(error));
        }
      );
    }
  }

  function changePrinting(from: number, to: number) {
    setChoosing(null);
    if (from === to) {
      return;
    }
    // A printing already on the list takes the copies in.
    updatePrintList((current) =>
      addToPrintList([], current.map((item) => (item.printing_id === from ? { ...item, printing_id: to } : item)))
    );
  }

  function clear() {
    if (window.confirm(`Take all ${plural(copies, "card")} off the print list?`)) {
      updatePrintList(() => []);
    }
  }

  function addPrevious() {
    const aside = readPrintList(readStored(PREVIOUS_LIST_KEY));
    updatePrintList((current) => addToPrintList(current, aside));
    store(PREVIOUS_LIST_KEY, "");
  }

  async function putIntoDeck() {
    const sent = source;
    if (sent?.kind !== "deck" || proxyItems.length === 0) {
      return;
    }
    setProxyBusy(true);
    setProxyError("");
    try {
      const result = await addProxiesToDeck(sent.deckId, proxyItems);
      // Unless another list was sent meanwhile (in another tab).
      const now = readPrintSource(readStored(PRINT_SOURCE_KEY));
      if (now?.kind === "deck" && now.id === sent.id) {
        store(PRINT_SOURCE_KEY, JSON.stringify({ ...now, added: true }));
      }
      setNotice(`${result.message}. You can undo this in History.`);
      await onCopiesChanged();
    } catch (error) {
      setProxyError(getErrorMessage(error));
    } finally {
      setProxyBusy(false);
    }
  }

  function startPrint(kind: PrintJob["kind"]) {
    setSettled(0);
    setJob({
      kind,
      phase: "loading",
      paper,
      layout,
      marks: settings.marks,
      pages: kind === "cards" ? pages : [],
    });
  }

  const output =
    job &&
    createPortal(
      <div className="print-output">
        <style>{`@page { size: ${job.paper.css}; margin: 0; }`}</style>
        {job.kind === "test" ? (
          <TestSheet paper={job.paper} layout={job.layout} />
        ) : (
          job.pages.map((page, index) => (
            <Sheet
              key={index}
              paper={job.paper}
              layout={job.layout}
              faces={page}
              marks={job.marks}
              forPrint={{ onSettled: () => setSettled((count) => count + 1) }}
            />
          ))
        )}
      </div>,
      document.body
    );

  return (
    <section className="print-view" aria-label="Print proxies">
      <div className="print-columns">
        <div className="print-list-panel">
          <h2>Cards to print</h2>
          {source && items.length > 0 && (
            <div className="print-source">
              <p>
                {source.kind === "deck" ? (
                  <>
                    Sent from deck{" "}
                    <Link href={`/locations/${source.deckId}`}>{source.deckName}</Link>.
                  </>
                ) : source.kind === "conflicts" ? (
                  "Sent from the deck conflicts: what is missing to have every deck built at once."
                ) : (
                  "Sent from your selection in the collection."
                )}
                {source.skipped.length > 0 &&
                  ` No printing in the catalog, so left out: ${source.skipped.join(", ")}.`}
              </p>
              {source.kind === "deck" &&
                (source.added ? (
                  <p>The printed cards are in {source.deckName} as proxies.</p>
                ) : (
                  proxyCount > 0 && (
                    <div className="print-source-action">
                      <span>
                        Printed {proxyCount === 1 ? "it" : "them"}? Put the{" "}
                        {plural(proxyCount, "card")} the deck sent into {source.deckName} as{" "}
                        {proxyCount === 1 ? "a proxy" : "proxies"}: copies with the finish
                        Paper/Proxy, worth nothing. Cards added here since stay out.
                      </span>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => void putIntoDeck()}
                        disabled={proxyBusy || loading}
                      >
                        {proxyBusy
                          ? "Putting them in..."
                          : `Put ${proxyCount === 1 ? "it" : "them"} into ${source.deckName}`}
                      </button>
                    </div>
                  )
                ))}
              {proxyError && (
                <p className="inline-error" role="alert">
                  {proxyError}
                </p>
              )}
            </div>
          )}
          {previous.length > 0 && (
            <div className="print-previous">
              <span>
                The list you had before ({plural(
                  previous.reduce((total, item) => total + item.quantity, 0),
                  "card"
                )}) was put aside.
              </span>
              <button type="button" className="text-button" onClick={addPrevious}>
                Add it back
              </button>
              <button type="button" className="text-button" onClick={() => store(PREVIOUS_LIST_KEY, "")}>
                Discard it
              </button>
            </div>
          )}
          <CatalogCardPicker
            id="print-search-results"
            label="Add a card to print"
            placeholder="Add a card: search the catalog..."
            collection={collection}
            onPick={addCard}
          >
            <button
              type="button"
              className="secondary-button"
              aria-expanded={listOpen}
              onClick={() => setListOpen((open) => !open)}
            >
              Add from a list
            </button>
          </CatalogCardPicker>
          {listOpen && (
            <div className="print-list-paste">
              <label>
                <span>
                  One card per line, e.g. “4 Lightning Bolt” or “1 Sol Ring (C21) 263”, as
                  the build dialog and the conflicts page copy them.
                </span>
                <textarea
                  rows={6}
                  value={listText}
                  onChange={(event) => setListText(event.target.value)}
                  disabled={listBusy}
                />
              </label>
              <div className="print-list-paste-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void addList()}
                  disabled={listBusy || !listText.trim()}
                >
                  {listBusy ? "Looking them up..." : "Add these cards"}
                </button>
              </div>
            </div>
          )}
          {listError && (
            <p className="inline-error" role="alert">
              {listError}
            </p>
          )}
          <p className="search-status" role="status">
            {notice}
          </p>
          {loadError && (
            <p className="inline-error" role="alert">
              The cards could not be loaded: {loadError}{" "}
              <button type="button" className="text-button" onClick={() => setRetry((count) => count + 1)}>
                Try again
              </button>
            </p>
          )}

          {items.length === 0 ? (
            <p className="deck-list-empty">
              Nothing to print yet. Add cards by searching, or paste a list.
            </p>
          ) : (
            <ul className="print-items">
              {items.map((item) => {
                const card = cards.get(item.printing_id);
                const missing = gone.has(item.printing_id);
                const options = card ? printings.get(card.oracle_id) : undefined;
                return (
                  <li key={item.printing_id} className={missing ? "missing" : undefined}>
                    <span className="print-item-art">
                      <CardImage
                        src={card?.faces[0]?.preview_uri}
                        alt=""
                        size="small"
                        fallback={<CardPlaceholder name={card?.card_name ?? "?"} />}
                      />
                    </span>
                    <span className="print-item-name">
                      <strong>{card?.card_name ?? (missing ? "No longer in the catalog" : "Loading...")}</strong>
                      {card && (
                        <small>
                          {card.set_code.toUpperCase()} #{card.collector_number}
                          {card.set_name ? ` · ${card.set_name}` : ""}
                          {card.faces.length === 2 ? " · front and back" : ""}
                          {card.faces.length === 0 ? " · no image to print" : ""}
                        </small>
                      )}
                    </span>
                    <span className="print-item-printing">
                    {card && choosing === card.printing_id ? (
                      options ? (
                        <select
                          aria-label={`Printing of ${card.card_name}`}
                          value={card.printing_id}
                          onChange={(event) => changePrinting(card.printing_id, Number(event.target.value))}
                          onBlur={() => setChoosing(null)}
                          autoFocus
                        >
                          {options
                            .filter((option) => option.printing_id !== undefined)
                            .map((option) => (
                              <option key={option.printing_id} value={option.printing_id}>
                                {option.set.toUpperCase()} #{option.collector_number} · {option.set_name}
                              </option>
                            ))}
                        </select>
                      ) : (
                        <small>Loading printings...</small>
                      )
                    ) : (
                      card && (
                        <button type="button" className="text-button" onClick={() => choosePrinting(card)}>
                          Other printing
                        </button>
                      )
                    )}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_QUANTITY}
                      aria-label={`Copies of ${card?.card_name ?? "this card"}`}
                      value={item.quantity}
                      onChange={(event) => setQuantity(item.printing_id, event.target.valueAsNumber)}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${card?.card_name ?? "this card"}`}
                      onClick={() => remove(item.printing_id)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {items.length > 0 && (
            <button type="button" className="text-button" onClick={clear}>
              Clear the list
            </button>
          )}
        </div>

        <div className="print-settings-panel">
          <h2>Page</h2>
          <label className="print-setting">
            <span>Paper</span>
            <select
              value={paper.key}
              onChange={(event) => saveSettings({ paper: event.target.value as Paper["key"] })}
            >
              {Object.values(PAPERS).map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label} ({option.width} × {option.height} mm)
                </option>
              ))}
            </select>
          </label>
          <label className="print-setting">
            <span>Gap between cards (mm)</span>
            <input
              type="number"
              min={0}
              max={maxGap(paper)}
              step={0.5}
              value={gap}
              onChange={(event) =>
                Number.isFinite(event.target.valueAsNumber) &&
                saveSettings({ gap: Math.min(maxGap(paper), Math.max(0, event.target.valueAsNumber)) })
              }
            />
          </label>
          <label className="print-setting print-setting-check">
            <input
              type="checkbox"
              checked={settings.marks}
              onChange={(event) => saveSettings({ marks: event.target.checked })}
            />
            <span>Crop marks</span>
          </label>
          <p className="print-summary">
            {plural(copies, "card")} · {plural(faces.length, "face")} to print ·{" "}
            <strong>{plural(pages.length, "page")}</strong>
          </p>
          <div className="print-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => startPrint("cards")}
              disabled={faces.length === 0 || loading || job !== null}
            >
              {job?.kind === "cards"
                ? job.phase === "loading"
                  ? `Loading images ${settled}/${toPrint}...`
                  : "Printing..."
                : "Print..."}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => startPrint("test")}
              disabled={job !== null}
            >
              Print a test page
            </button>
            {job && (
              <button type="button" className="text-button" onClick={() => setJob(null)}>
                {job.phase === "printing" ? "Done" : "Cancel"}
              </button>
            )}
          </div>
          <p className="import-description">
            In the print dialog, keep the scale at 100 % (“Actual size”, not “Fit to page”)
            and the margins at Default or None. Print the test page first: its frame must
            measure 63 × 88 mm, like a real card. Proxies are for test games and casual
            rounds, not tournaments.
          </p>
        </div>
      </div>

      {pages.length > 0 && (
        <div className="print-preview" aria-label="Preview">
          {pages.map((page, index) => (
            <figure key={index}>
              <Sheet paper={paper} layout={layout} faces={page} marks={settings.marks} />
              <figcaption>
                Page {index + 1} of {pages.length}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      {output}
    </section>
  );
}
