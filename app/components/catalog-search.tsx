"use client";

import { compareText } from "../locale";
import { useEffect, useMemo, useState } from "react";
import type { ScryfallCard } from "@/types/scryfall";
import {
  getCardPrintings,
  searchCardCatalog,
  type CardCatalogStatus,
} from "../actions";

const MIN_QUERY_LENGTH = 2;
const MAX_RESULTS = 24;
const SEARCH_DELAY_MS = 150;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type SearchState = { query: string; results: ScryfallCard[]; error: string };

/**
 * Searches card names in the local catalog while the user types (from two
 * characters on, slightly debounced). Results belong to the query they were
 * fetched for, so they disappear as soon as the query changes.
 */
export function useCatalogSearch(query: string, enabled: boolean) {
  const trimmed = query.trim();
  const active = enabled && trimmed.length >= MIN_QUERY_LENGTH;
  const [state, setState] = useState<SearchState>({
    query: "",
    results: [],
    error: "",
  });

  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;
    const timeoutId = window.setTimeout(async () => {
      try {
        const results = await searchCardCatalog(trimmed);
        if (!cancelled) {
          setState({
            query: trimmed,
            results: results.slice(0, MAX_RESULTS),
            error: "",
          });
        }
      } catch (error) {
        if (!cancelled) {
          setState({ query: trimmed, results: [], error: getErrorMessage(error) });
        }
      }
    }, SEARCH_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [active, trimmed]);

  const current = active && state.query === trimmed;
  return {
    results: current ? state.results : [],
    error: current ? state.error : "",
    searching: active && !current,
  };
}

type PrintingsState = {
  oracleId: string | null;
  printings: ScryfallCard[];
  error: string;
};

const NO_PRINTINGS: ScryfallCard[] = [];

/** All printings of a card in the local catalog, newest first. */
export function useCardPrintings(card: ScryfallCard | null) {
  const oracleId = card?.oracle_id ?? null;
  const [state, setState] = useState<PrintingsState>({
    oracleId: null,
    printings: NO_PRINTINGS,
    error: "",
  });

  useEffect(() => {
    if (!oracleId) {
      return;
    }
    let cancelled = false;
    getCardPrintings(oracleId).then(
      (printings) => {
        if (!cancelled) {
          setState({
            oracleId,
            printings: [...printings].sort((left, right) =>
              compareText(right.released_at ?? "", left.released_at ?? "")
            ),
            error: "",
          });
        }
      },
      (error) => {
        if (!cancelled) {
          setState({ oracleId, printings: NO_PRINTINGS, error: getErrorMessage(error) });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [oracleId]);

  // A card without Oracle ID has no other printings to look up.
  const onlyItself = useMemo(() => (card ? [card] : NO_PRINTINGS), [card]);
  if (!card) {
    return { printings: NO_PRINTINGS, loading: false, error: "" };
  }
  if (!oracleId) {
    return { printings: onlyItself, loading: false, error: "" };
  }
  const current = state.oracleId === oracleId;
  return {
    printings: current ? state.printings : NO_PRINTINGS,
    loading: !current,
    error: current ? state.error : "",
  };
}

/**
 * Explains why catalog search is unavailable (not downloaded, updating,
 * failed) and offers to start the download. Renders nothing when ready.
 */
export function CatalogStatusNotice({
  status,
  onSync,
}: {
  status: CardCatalogStatus | null;
  onSync: () => void;
}) {
  if (
    !status ||
    (status.status === "ready" && !status.refreshing && !status.error)
  ) {
    return null;
  }
  return (
    <div className="catalog-status" role="status">
      <p>{status.message}</p>
      {status.error && <p className="inline-error">{status.error}</p>}
      {(status.status === "missing" ||
        status.status === "error" ||
        status.error) && (
        <button type="button" className="secondary-button" onClick={onSync}>
          {status.status === "missing" ? "Download catalog" : "Retry catalog sync"}
        </button>
      )}
    </div>
  );
}
