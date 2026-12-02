"use client";

import { APP_LOCALE } from "./locale";
import { useEffect, useMemo, useState } from "react";
import type { Card } from "@/types/card";
import { buildDeck, getDeckNeeds, type DeckView, type Location } from "./actions";
import Modal from "./components/modal";
import VersionPicker, { type VersionTone } from "./components/version-picker";
import {
  gatherCopyIds,
  openSwaps,
  pickList,
  planBuild,
  type BuildPlan,
  type BuildSource,
} from "./deck-build";

type DeckBuildDialogProps = {
  deck: DeckView;
  collection: Card[];
  locations: Location[];
  onClose: () => void;
  onBuilt: (message: string) => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function copies(count: number) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? "copy" : "copies"}`;
}

/** "C21 #263 · Foil · German": defaults (nonfoil, English) left out. */
function version(source: BuildSource) {
  return [
    `${source.printing.set_code.toUpperCase()} #${source.printing.collector_number}`,
    source.finish !== "Nonfoil" ? source.finish : null,
    source.language !== "English" ? source.language : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function place(source: BuildSource) {
  return source.kind === "deck"
    ? `from deck ${source.locationName}`
    : source.kind === "unassigned"
      ? "unassigned"
      : `from ${source.locationName}`;
}

/** Building a deck (AP 4.1): choose where each missing copy comes from, then
 * gather them by place, tick off what you found, and put those in. */
export default function DeckBuildDialog({
  deck,
  collection,
  locations,
  onClose,
  onBuilt,
}: DeckBuildDialogProps) {
  const [plan, setPlan] = useState<BuildPlan | null>(null);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [step, setStep] = useState<"choose" | "gather">("choose");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  // Planned once, from what was there on opening: a reload in the background
  // must not throw away the choices made.
  const [opened] = useState(() => ({ deck, collection, locations }));

  useEffect(() => {
    let active = true;
    getDeckNeeds().then(
      (needs) => {
        if (!active) {
          return;
        }
        const next = planBuild(opened.deck, opened.collection, opened.locations, needs);
        setPlan(next);
        setSelections(
          Object.fromEntries(next.slots.map((slot) => [slot.id, slot.defaultKey ?? ""]))
        );
      },
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [opened]);

  const groups = useMemo(() => (plan ? pickList(plan, selections) : []), [plan, selections]);
  const chosen = useMemo(() => {
    const counts = new Map<string, number>();
    for (const key of Object.values(selections)) {
      if (key) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }, [selections]);

  if (!plan) {
    return (
      <Modal
        className="deck-list-modal deck-build-modal"
        titleId="deck-build-title"
        eyebrow={`BUILD ${deck.name.toUpperCase()}`}
        title="Gather the cards"
        onClose={onClose}
      >
        {error ? (
          <p className="inline-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="search-status">Looking for the cards...</p>
        )}
      </Modal>
    );
  }

  const fromDecks = groups.filter((group) => group.kind === "deck");
  const short = fromDecks.filter((group) => group.leavesShort.length > 0);
  const taking = groups.reduce(
    (total, group) => total + group.items.reduce((sum, item) => sum + item.count, 0),
    0
  );
  const notOwned = plan.notOwned.reduce((total, item) => total + item.quantity, 0);
  const lent = plan.lent.reduce((total, item) => total + item.quantity, 0);
  const landBox = plan.landBox.reduce((total, item) => total + item.quantity, 0);
  const swapsOpen = openSwaps(plan, selections);
  const gathered = gatherCopyIds(plan, groups, ticked, selections);
  // "Tick all" is for the pick list; proxy swaps stay a choice of their own.
  const everything = new Set(groups.flatMap((group) => group.items.map((item) => item.key)));
  const allTicked = everything.size > 0 && [...everything].every((key) => ticked.has(key));

  function toggle(key: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  async function copyShoppingList() {
    const text = plan!.notOwned.map((item) => `${item.quantity} ${item.name}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${text}\n`);
      setCopied(true);
    } catch {
      setError("The browser did not allow copying.");
    }
  }

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const result = await buildDeck(deck.id, gathered.copyIds, gathered.swapOut);
      onBuilt(result.message);
    } catch (buildError) {
      setError(getErrorMessage(buildError));
      setBusy(false);
    }
  }

  const missingLists = (
    <>
      {step === "choose" && short.length > 0 && (
        <div className="deck-import-notes">
          <span>With these choices, other decks lack cards</span>
          <ul>
            {short.map((group) => (
              <li key={group.key}>
                {group.name}: {group.leavesShort.join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {notOwned > 0 && (
        <div className="deck-list-missing">
          <span>Not owned: proxy or buy</span>
          <ul>
            {plan.notOwned.map((item) => (
              <li key={item.name}>
                {item.quantity}× {item.name}
              </li>
            ))}
          </ul>
          <button type="button" className="text-button" onClick={() => void copyShoppingList()}>
            {copied ? "Copied" : "Copy as a list"}
          </button>
        </div>
      )}
      {lent > 0 && (
        <div className="deck-import-notes">
          <span>Lent out: ask for them back</span>
          <ul>
            {plan.lent.map((item) => (
              <li key={item.name}>
                {item.quantity}× {item.name} ({item.borrowers.join(", ")})
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );

  return (
    <Modal
      className="deck-list-modal deck-build-modal"
      titleId="deck-build-title"
      eyebrow={`BUILD ${deck.name.toUpperCase()}`}
      title={step === "choose" ? "Choose the copies" : "Gather the cards"}
      busy={busy}
      onClose={onClose}
    >
      <div className="deck-list-summary">
        <span>
          <strong>{taking}</strong> to gather
        </span>
        {fromDecks.length > 0 && (
          <span className={short.length > 0 ? "deck-import-warning" : undefined}>
            <strong>{fromDecks.reduce((total, group) => total + group.items.reduce((sum, item) => sum + item.count, 0), 0)}</strong>{" "}
            from other decks
          </span>
        )}
        {landBox > 0 && (
          <span>
            <strong>{landBox}</strong> basic lands from the land box
          </span>
        )}
        {lent > 0 && (
          <span>
            <strong>{lent}</strong> lent out
          </span>
        )}
        {notOwned > 0 && (
          <span className="deck-import-warning">
            <strong>{notOwned}</strong> not owned
          </span>
        )}
      </div>

      {step === "choose" ? (
        <>
          <p className="import-description">
            Each copy the deck lacks comes from the place chosen below: your
            preferred printing from storage first, then other printings, then
            proxies, then other decks. Change any of them; nothing moves yet.
          </p>
          {plan.slots.length === 0 ? (
            <p className="deck-list-empty">
              Nothing of yours can fill the deck’s gaps
              {landBox > 0 ? "; the basic lands come from your land box" : ""}.
            </p>
          ) : (
            <div className="version-picker-grid">
              {plan.slots.map((slot) => {
                const selectedKey = selections[slot.id] ?? "";
                const selected = slot.sources.find((source) => source.key === selectedKey);
                const shown = selected ?? slot.sources[0];
                const tone: VersionTone = !selected
                  ? "inactive"
                  : selected.kind === "deck"
                    ? "warning"
                    : "positive";
                return (
                  <VersionPicker
                    key={slot.id}
                    label={slot.row.card_name}
                    cardName={slot.row.card_name}
                    imageUri={shown.printing.image_uri ?? slot.row.image_uri}
                    detail={`${shown.printing.set_name ?? shown.printing.set_code.toUpperCase()} · #${shown.printing.collector_number}`}
                    tone={tone}
                    badge={selected ? place(selected) : "Not taken"}
                    options={[
                      ...slot.sources.map((source) => {
                        const free =
                          source.copyIds.length -
                          (chosen.get(source.key) ?? 0) +
                          (source.key === selectedKey ? 1 : 0);
                        const spare =
                          source.kind === "deck"
                            ? plan.spare.get(source.locationId!)?.get(source.card.id) ?? 0
                            : null;
                        return {
                          value: source.key,
                          label: `${version(source)} · ${place(source)} (${Math.max(free, 0)} free${
                            spare === null ? "" : `, it can spare ${spare}`
                          })${source.proxy ? " · proxy" : ""}`,
                          disabled: free <= 0,
                        };
                      }),
                      { value: "", label: "Don’t take one" },
                    ]}
                    value={selectedKey}
                    disabled={busy}
                    onChange={(value) => {
                      setSelections((current) => ({ ...current, [slot.id]: value }));
                      // Ticks were for the old pick list.
                      setTicked(new Set());
                    }}
                  />
                );
              })}
            </div>
          )}
          {missingLists}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => setStep("gather")}
              disabled={taking === 0 && swapsOpen.length === 0}
            >
              Next: the pick list
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="import-description">
            Tick each card once you have it in hand. Only what is ticked goes
            into the deck, so you can build it in part; the rest stays where it
            is. You can undo this in History.
          </p>
          <div className="deck-pick-groups">
            {groups.map((group) => (
              <section key={group.key} className="deck-pick-group" aria-label={group.name}>
                <h3>
                  {group.kind === "deck" ? `From deck ${group.name}` : group.kind === "unassigned" ? "Unassigned" : `From ${group.name}`}
                </h3>
                {group.leavesShort.length > 0 && (
                  <p className="deck-pick-warning" role="note">
                    <span aria-hidden="true">!</span> {group.name} will lack:{" "}
                    {group.leavesShort.join(" · ")}
                  </p>
                )}
                <ul>
                  {group.items.map((item) => (
                    <li key={item.key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={ticked.has(item.key)}
                          onChange={() => toggle(item.key)}
                          disabled={busy}
                        />
                        <span>
                          {item.count}× {item.source.card.name}
                          <small>
                            {version(item.source)}
                            {item.source.proxy ? " · proxy" : ""}
                          </small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {plan.landBox.length > 0 && (
              <section className="deck-pick-group land-box" aria-label="Basic lands">
                <h3>From your land box</h3>
                <p>
                  {plan.landBox.map((item) => `${item.quantity}× ${item.name}`).join(" · ")}
                </p>
                <small>Basic lands you have not scanned: nothing to book.</small>
              </section>
            )}
          </div>
          {swapsOpen.length > 0 && (
            <fieldset className="deck-pick-swaps" disabled={busy}>
              <legend>Real cards for proxies (optional)</legend>
              {swapsOpen.map((swap) => (
                <label key={swap.key}>
                  <input
                    type="checkbox"
                    checked={ticked.has(swap.key)}
                    onChange={() => toggle(swap.key)}
                  />
                  <span>
                    {swap.cardName}: the copy {place(swap.source)} ({version(swap.source)}) takes
                    the proxy’s place; the proxy goes back home.
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {missingLists}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => setStep("choose")} disabled={busy}>
              Back
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() =>
                setTicked(
                  new Set(
                    allTicked
                      ? [...ticked].filter((key) => !everything.has(key))
                      : [...ticked, ...everything]
                  )
                )
              }
              disabled={busy || everything.size === 0}
            >
              {allTicked ? "Untick all" : "Tick all"}
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => void confirm()}
              disabled={busy || gathered.copyIds.length === 0}
            >
              {busy
                ? "Putting them in..."
                : gathered.copyIds.length === 0
                  ? "Tick what you have gathered"
                  : `Put ${copies(gathered.copyIds.length)} into the deck`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
