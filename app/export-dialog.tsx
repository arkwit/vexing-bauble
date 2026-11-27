"use client";

import { useState } from "react";
import type { Card } from "@/types/card";
import {
  exportFileName,
  toManaBoxCsv,
  toMoxfieldCsv,
  type LocationName,
} from "./collection-export";
import Modal from "./components/modal";

type ExportDialogProps = {
  collection: Card[];
  locations: LocationName[];
  onClose: () => void;
};

function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking right away can cancel a large download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function fileNameFrom(disposition: string | null) {
  return /filename="?([^";]+)"?/i.exec(disposition ?? "")?.[1];
}

function ExportOption({
  icon,
  title,
  detail,
  action,
  busy = false,
  disabled = false,
  onClick,
}: {
  icon: string;
  title: string;
  detail: string;
  action: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="file-picker export-option">
      <div className="file-picker-title">
        <span className="file-picker-icon" aria-hidden="true">
          {busy ? <span className="progress-spinner" /> : icon}
        </span>
        <span>
          <strong>{title}</strong>
          <small>{detail}</small>
        </span>
      </div>
      <div className="file-picker-controls">
        <button
          type="button"
          className="file-browse-button"
          onClick={onClick}
          disabled={disabled}
        >
          {action}
        </button>
      </div>
    </div>
  );
}

export default function ExportDialog({
  collection,
  locations,
  onClose,
}: ExportDialogProps) {
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState("");
  const copies = collection.reduce(
    (total, card) =>
      total +
      card.printings.reduce((sum, printing) => sum + printing.copies.length, 0),
    0
  );

  function saveCsv(kind: string, csv: string) {
    setError("");
    saveFile(new Blob([csv], { type: "text/csv;charset=utf-8" }), exportFileName(kind));
  }

  async function downloadBackup() {
    setBackupBusy(true);
    setError("");
    try {
      const response = await fetch("/api/backup", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(
          (await response.text()) || `Backup failed (HTTP ${response.status}).`
        );
      }
      saveFile(
        await response.blob(),
        fileNameFrom(response.headers.get("content-disposition")) ??
          "vexing-bauble-backup.zip"
      );
    } catch (backupError) {
      setError(
        backupError instanceof Error ? backupError.message : String(backupError)
      );
    } finally {
      setBackupBusy(false);
    }
  }

  return (
    <Modal
      className="import-modal export-modal"
      titleId="export-title"
      eyebrow="TAKE YOUR COLLECTION ALONG"
      title="Export and backup"
      busy={backupBusy}
      onClose={onClose}
    >
      <p className="import-description">
        Exports contain all {copies.toLocaleString()} copies of your collection,
        whatever this page shows.
      </p>
      <div className="export-options">
        <ExportOption
          icon="↓"
          title="ManaBox CSV"
          detail="Imports again here without duplicates, and into ManaBox. With location, purchase price and date."
          action="Download CSV"
          disabled={backupBusy || copies === 0}
          onClick={() => saveCsv("manabox", toManaBoxCsv(collection, locations))}
        />
        <ExportOption
          icon="↓"
          title="Moxfield CSV"
          detail="For Moxfield's collection import. Prices carry no currency; Moxfield assumes your account's."
          action="Download CSV"
          disabled={backupBusy || copies === 0}
          onClick={() => saveCsv("moxfield", toMoxfieldCsv(collection))}
        />
        <ExportOption
          icon="↓"
          title="Database backup"
          detail={
            backupBusy
              ? "Creating the backup. This takes a few seconds."
              : "Everything, including the card catalog, as a .zip of about 50 MB."
          }
          action={backupBusy ? "Creating..." : "Download backup"}
          busy={backupBusy}
          disabled={backupBusy}
          onClick={downloadBackup}
        />
      </div>
      <p className="import-section-help export-restore-help">
        To restore a backup, stop the backend and replace backend/collection.db
        with the collection.db from the zip. The zip’s README.txt has the steps.
      </p>
      {error && (
        <div className="import-error" role="alert">
          <strong>The download could not be created</strong>
          <p>{error}</p>
        </div>
      )}
      <div className="modal-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={onClose}
          disabled={backupBusy}
        >
          Close
        </button>
      </div>
    </Modal>
  );
}
