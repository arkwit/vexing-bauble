"use client";

import { useEffect, useState } from "react";
import { deletePriceAlert, getPriceAlerts, rearmPriceAlert, type PriceAlert } from "./actions";
import { CardImage, CardPlaceholder } from "./components/card-image";
import { formatEuro } from "./deck-stats";
import { formatDay } from "./price-history-view";
import { describeAlert, describeFired } from "./price-alerts";

type AlertsProps = {
  /** Changes when an alert changed elsewhere: the list reloads. */
  version: number;
  /** Opens the card's details, if the printing is in the collection. */
  onOpen: (printingId: number) => void;
  canOpen: (printingId: number) => boolean;
  onChanged: () => void;
};

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function useAlerts(version: number) {
  const [alerts, setAlerts] = useState<PriceAlert[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getPriceAlerts().then(
      (loaded) => {
        if (active) {
          setAlerts(loaded);
          setError("");
        }
      },
      (loadError) => active && setError(getErrorMessage(loadError))
    );
    return () => {
      active = false;
    };
  }, [version]);
  return { alerts, error };
}

const printingLabel = (alert: PriceAlert) =>
  `${alert.set_code.toUpperCase()} #${alert.collector_number} · ${alert.finish}`;

function AlertActions({ alert, onOpen, canOpen, onChanged, dismiss }: AlertsProps & { alert: PriceAlert; dismiss: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      onChanged();
    } catch (actionError) {
      setError(getErrorMessage(actionError));
    } finally {
      // The row stays for an alert that watches again.
      setBusy(false);
    }
  }

  return (
    <span className="price-alert-actions">
      {canOpen(alert.printing_id) && (
        <button type="button" className="text-button" onClick={() => onOpen(alert.printing_id)}>
          Open card
        </button>
      )}
      {/* Only a change watches again, from the price now (see the editor). */}
      {alert.triggered_day && alert.kind === "change" && (
        <button type="button" className="text-button" onClick={() => void run(() => rearmPriceAlert(alert.id))} disabled={busy}>
          Watch again
        </button>
      )}
      <button type="button" className="text-button" onClick={() => void run(() => deletePriceAlert(alert.id))} disabled={busy}>
        {dismiss}
      </button>
      {error && (
        <span className="inline-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

/** Fired alerts, at the top of every page until dismissed: the notice when
 * the app opens (AP 6.2). */
export function PriceAlertsBanner(props: AlertsProps) {
  const { alerts } = useAlerts(props.version);
  const fired = (alerts ?? []).filter((alert) => alert.triggered_day);
  if (fired.length === 0) {
    return null;
  }
  return (
    <section className="price-alerts-banner" aria-label="Price alerts">
      <strong>
        <span aria-hidden="true">◆</span>{" "}
        {fired.length === 1 ? "A price alert fired" : `${fired.length} price alerts fired`}
      </strong>
      <ul>
        {fired.map((alert) => (
          <li key={alert.id}>
            <span>
              {formatDay(alert.triggered_day!)}: <b>{alert.card_name}</b> ({printingLabel(alert)}){" "}
              {describeFired(alert, formatEuro)}
            </span>
            <AlertActions {...props} alert={alert} dismiss="Dismiss" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every alert, on the overview: what it watches for and how it stands. */
export function PriceAlertsOverview(props: AlertsProps) {
  const { alerts, error } = useAlerts(props.version);
  if (error) {
    return (
      <p className="inline-error" role="alert">
        The price alerts could not be loaded: {error}
      </p>
    );
  }
  if (alerts === null) {
    return <p className="search-status">Loading the price alerts...</p>;
  }
  if (alerts.length === 0) {
    return (
      <p className="deck-list-empty">
        No price alerts yet. Open a card to set one: when its price rises to or falls to an
        amount, or moves by a share.
      </p>
    );
  }
  return (
    <ul className="price-alerts-list">
      {alerts.map((alert) => (
        <li key={alert.id} className={alert.triggered_day ? "fired" : undefined}>
          <span className="price-mover-art">
            <CardImage src={alert.image_uri} alt="" size="small" fallback={<CardPlaceholder name={alert.card_name} />} />
          </span>
          <span className="price-mover-name">
            <strong>{alert.card_name}</strong>
            <small>{printingLabel(alert)}</small>
          </span>
          <span className="price-alert-state">
            <span>When it {describeAlert(alert, formatEuro)}</span>
            <small>
              {alert.triggered_day ? (
                <>
                  <b>Fired {formatDay(alert.triggered_day)}:</b> {describeFired(alert, formatEuro)}
                </>
              ) : (
                `Watching; now ${alert.current_price === null ? "no price" : formatEuro(alert.current_price)}`
              )}
            </small>
          </span>
          <AlertActions {...props} alert={alert} dismiss="Delete" />
        </li>
      ))}
    </ul>
  );
}
