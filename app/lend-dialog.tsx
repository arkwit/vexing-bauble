"use client";

import { APP_LOCALE } from "./locale";
import { useState } from "react";
import { lendCopies, type Location } from "./actions";
import Modal from "./components/modal";
import { foldCase, today } from "./loans";

type LendDialogProps = {
  copyIds: number[];
  /** Existing loans, to suggest their borrowers. */
  loans: Location[];
  onClose: () => void;
  /** `joined`: the copies went to an open loan rather than a new one. */
  onLent: (loan: Location, copies: number, joined: boolean) => void;
};

export default function LendDialog({ copyIds, loans, onClose, onLent }: LendDialogProps) {
  const [borrower, setBorrower] = useState("");
  const [lentAt, setLentAt] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const existing = loans.find(
    (loan) => foldCase(loan.borrower ?? "") === foldCase(borrower)
  );
  const copies = `${copyIds.length.toLocaleString(APP_LOCALE)} ${copyIds.length === 1 ? "copy" : "copies"}`;

  async function lend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const loan = await lendCopies(copyIds, borrower.trim(), lentAt || null);
      // The backend decides; should it match a borrower the check above
      // missed, the notice still says so.
      onLent(loan, copyIds.length, loans.some((open) => open.id === loan.id));
    } catch (lendError) {
      setError(lendError instanceof Error ? lendError.message : String(lendError));
      setBusy(false);
    }
  }

  return (
    <Modal
      className="lend-modal"
      titleId="lend-title"
      eyebrow="CARDS LEAVING THE HOUSE"
      title={`Lend ${copies}`}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={lend}>
        <p className="import-description">
          The copies move to the loan and remember where they came from. When
          they come back, “Mark as returned” puts them there again.
        </p>
        <div className="lend-fields">
          <label className="field">
            <span>Lent to</span>
            <input
              type="text"
              list="lend-borrowers"
              maxLength={80}
              autoComplete="off"
              placeholder="Name"
              value={borrower}
              onChange={(event) => setBorrower(event.target.value)}
              autoFocus
            />
            <datalist id="lend-borrowers">
              {loans.map((loan) => (
                <option key={loan.id} value={loan.borrower ?? ""} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Since</span>
            <input
              type="date"
              value={lentAt}
              onChange={(event) => setLentAt(event.target.value)}
              disabled={existing !== undefined}
            />
          </label>
        </div>
        {existing && (
          <p className="import-section-help">
            Added to the open loan “{existing.name}”, which keeps its date.
          </p>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="primary-button" disabled={busy || !borrower.trim()}>
            {busy ? "Lending..." : `Lend ${copies}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
