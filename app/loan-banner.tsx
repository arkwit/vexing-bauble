"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import { returnLoan, type Location } from "./actions";
import { describeLoan } from "./loans";

type LoanBannerProps = {
  loan: Location;
  copies: number;
  /** The copies' current value, formatted. */
  value: string | null;
  onReturned: (message: string) => void;
};

/** On a loan's page: who has the cards, and "Mark as returned". */
export default function LoanBanner({ loan, copies, value, onReturned }: LoanBannerProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function markReturned() {
    if (
      !window.confirm(
        `Did ${loan.borrower} give back all ${copies} ${copies === 1 ? "copy" : "copies"}? They go back to the location they came from, or become unassigned. You can undo this in History.`
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      onReturned((await returnLoan(loan.id)).message);
    } catch (returnError) {
      setError(returnError instanceof Error ? returnError.message : String(returnError));
      setBusy(false);
    }
  }

  return (
    <section className="loan-banner" aria-label="Loan">
      <div>
        <p className="eyebrow">LENT OUT</p>
        <strong>{describeLoan(loan)}</strong>
        <small>
          {copies.toLocaleString(APP_LOCALE)} {copies === 1 ? "copy" : "copies"}
          {value ? ` · worth ${value}` : ""}
        </small>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <button
        type="button"
        className="primary-button"
        onClick={() => void markReturned()}
        disabled={busy}
      >
        {busy ? "Returning..." : "Mark as returned"}
      </button>
    </section>
  );
}
