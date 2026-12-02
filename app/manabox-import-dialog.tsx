"use client";

import { APP_LOCALE } from "./locale";
import { useMemo, useRef, useState } from "react";
import type { Card } from "@/types/card";
import { deleteManyOwnedCopies, importManaBoxCollection, type Location } from "./actions";
import Modal from "./components/modal";
import { parseManaBoxCsv, type ManaBoxParseResult } from "./manabox-csv";
import { planManaBoxImport, type CopyGroup } from "./manabox-import";

type ManaBoxImportDialogProps = {
  collection: Card[];
  /** The export is one location's content: compared with its copies only,
   * new copies go there (AP 7.3). Without it, the whole collection. */
  location?: Location | null;
  /** Reloads the collection; the plan is then recomputed against it. */
  refreshCollection: () => Promise<unknown>;
  onClose: () => void;
  onImported: (message: string) => void;
};

// Tables scroll; beyond this many rows they only say how many are left.
const TABLE_LIMIT = 50;

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString(APP_LOCALE)} ${count === 1 ? one : many}`;
}

function GroupTable({
  groups,
  countLabel,
  count,
}: {
  groups: CopyGroup[];
  countLabel: string;
  count: (group: CopyGroup) => string;
}) {
  return (
    <div className="preview-table-wrap">
      <table className="preview-table">
        <thead>
          <tr>
            <th>Card</th>
            <th>Set</th>
            <th>{countLabel}</th>
            <th>Condition · finish · language</th>
          </tr>
        </thead>
        <tbody>
          {groups.slice(0, TABLE_LIMIT).map((group) => (
            <tr key={group.key}>
              <td>{group.name}</td>
              <td>
                {group.setCode
                  ? `${group.setCode.toUpperCase()} #${group.collectorNumber}`
                  : "—"}
              </td>
              <td>{count(group)}</td>
              <td>
                {group.condition} · {group.finish} · {group.language}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {groups.length > TABLE_LIMIT && (
        <p className="preview-more">
          And {groups.length - TABLE_LIMIT} more rows
        </p>
      )}
    </div>
  );
}

export default function ManaBoxImportDialog({
  collection,
  location = null,
  refreshCollection,
  onClose,
  onImported,
}: ManaBoxImportDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ManaBoxParseResult | null>(null);
  const [deleteExtras, setDeleteExtras] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const plan = useMemo(
    () =>
      parsed && parsed.errors.length === 0
        ? planManaBoxImport(parsed, collection, { locationId: location?.id ?? null })
        : null,
    [parsed, collection, location]
  );
  const deleteCount = deleteExtras && plan ? plan.extraCopies : 0;
  const hasWork = plan !== null && (plan.newCopies > 0 || deleteCount > 0);

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    setFileName(file.name);
    setError("");
    setDeleteExtras(false);
    try {
      setParsed(parseManaBoxCsv(await file.text()));
    } catch (readError) {
      setParsed(null);
      setError(getErrorMessage(readError));
    }
  }

  async function handleImport() {
    if (!plan || !hasWork) {
      return;
    }
    const extraIds = deleteExtras
      ? plan.extraGroups.flatMap((group) => group.copyIds)
      : [];

    setBusy(true);
    setError("");
    try {
      if (plan.printings.length > 0) {
        await importManaBoxCollection(plan.printings, plan.expectedCollection);
      }
      if (extraIds.length > 0) {
        await deleteManyOwnedCopies(extraIds, "no longer in the ManaBox export");
      }
      await refreshCollection();
      onImported(
        [
          plan.newCopies > 0
            ? `Imported ${plural(plan.newCopies, "new copy", "new copies")}.`
            : "",
          plan.existingCopies > 0
            ? `${plural(plan.existingCopies, "copy was", "copies were")} already in your collection.`
            : "",
          extraIds.length > 0
            ? `Deleted ${plural(extraIds.length, "copy", "copies")} no longer in the export.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
      );
    } catch (importError) {
      setError(getErrorMessage(importError));
      // Even a failed request may have been saved (e.g. the response got
      // lost), so plan a retry against what the backend actually has. If this
      // reload fails too, the backend refuses the outdated plan's import.
      await refreshCollection().catch(() => undefined);
      setBusy(false);
    }
  }

  return (
    <Modal
      className="import-modal"
      titleId="import-title"
      eyebrow={location ? "MANABOX EXPORT OF ONE PLACE" : "BRING YOUR COLLECTION OVER"}
      title={location ? `Import into ${location.name}` : "Import from ManaBox"}
      busy={busy}
      onClose={onClose}
    >
      {location ? (
        <p className="import-description">
          Choose the ManaBox CSV export of what is in {location.name}, for
          example a ManaBox binder you scanned it into. It is compared only
          with the copies in {location.name}, by printing, finish, language
          and condition: new ones are added there, the ones already there stay
          as they are, and copies elsewhere are not touched.
          {location.kind === "deck" && " The deck list stays as it is."} For
          your whole collection, import from “All collection”.
        </p>
      ) : (
        <p className="import-description">
          Choose a ManaBox collection CSV export. Copies already in your
          collection are recognized by printing, finish, language and condition,
          so only what is new gets added; existing copies keep their purchase
          data and locations.
        </p>
      )}
      <div className="file-picker">
        <div className="file-picker-title">
          <span className="file-picker-icon" aria-hidden="true">↑</span>
          <span>
            <strong>Choose your ManaBox export</strong>
            <small>CSV file · must include Scryfall ID and Quantity</small>
          </span>
        </div>
        <div className="file-picker-controls">
          <span className="upload-file-name">
            {fileName || "No file selected"}
          </span>
          <button
            type="button"
            className="file-browse-button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
          >
            Browse files
          </button>
        </div>
        <input
          ref={fileInputRef}
          id="manabox-csv-file"
          className="file-input-hidden"
          type="file"
          accept=".csv,text/csv,application/vnd.ms-excel"
          aria-label="Choose ManaBox CSV file"
          onChange={handleFile}
          disabled={busy}
        />
      </div>

      {parsed && parsed.errors.length > 0 && (
        <div className="import-preview">
          <div className="import-validation" role="alert">
            <strong>Fix these CSV issues before importing:</strong>
            <ul>
              {parsed.errors.slice(0, 8).map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
            {parsed.errors.length > 8 && (
              <span>And {parsed.errors.length - 8} more issues.</span>
            )}
          </div>
        </div>
      )}

      {plan && (
        <div className="import-preview">
          <div className="import-plan-summary">
            <span>
              <strong>{plan.newCopies.toLocaleString(APP_LOCALE)}</strong> new
            </span>
            <span>
              <strong>{plan.existingCopies.toLocaleString(APP_LOCALE)}</strong> already in{" "}
              {location ? location.name : "your collection"}
            </span>
            <span>
              <strong>{plan.extraCopies.toLocaleString(APP_LOCALE)}</strong> in{" "}
              {location ? location.name : "the app"} but not in this export
            </span>
          </div>

          {plan.newGroups.length > 0 ? (
            <section className="import-section" aria-label="New copies">
              <h3>New copies</h3>
              <GroupTable
                groups={plan.newGroups}
                countLabel="Add"
                count={(group) =>
                  String(group.inExport - group.inApp)
                }
              />
            </section>
          ) : (
            <p className="search-status import-nothing-new">
              Everything in this export is already in{" "}
              {location ? location.name : "your collection"}.
            </p>
          )}

          {plan.extraGroups.length > 0 && (
            <section
              className="import-section"
              aria-label="In the app but not in this export"
            >
              <h3>{location ? `In ${location.name}` : "In the app"} but not in this export</h3>
              <p className="import-section-help">
                Added in the app, sold or traded since, or edited after the
                last import. Kept unless you choose to delete them. Proxies are
                never listed.
              </p>
              <GroupTable
                groups={plan.extraGroups}
                countLabel="Not in export"
                count={(group) =>
                  `${group.inApp - group.inExport} of ${group.inApp}`
                }
              />
              <label className="import-delete-option">
                <input
                  type="checkbox"
                  checked={deleteExtras}
                  onChange={(event) => setDeleteExtras(event.target.checked)}
                  disabled={busy}
                />
                <span>
                  Delete these{" "}
                  {plural(plan.extraCopies, "copy", "copies")} from the
                  collection. Only if this export contains{" "}
                  {location ? `everything in ${location.name}` : "your complete collection"}.
                </span>
              </label>
            </section>
          )}
        </div>
      )}

      {busy && (
        <div className="import-progress" role="status">
          <span className="progress-spinner" aria-hidden="true" />
          <span>
            <strong>Import in progress</strong>
            <small>
              {[
                plan && plan.newCopies > 0
                  ? `Saving ${plural(plan.newCopies, "copy", "copies")}`
                  : "",
                deleteCount > 0
                  ? `deleting ${plural(deleteCount, "copy", "copies")}`
                  : "",
              ]
                .filter(Boolean)
                .join(" and ")}
              . Keep this window open.
            </small>
          </span>
        </div>
      )}
      {error && (
        <div className="import-error" role="alert">
          <strong>The import could not be completed</strong>
          <p>{error}</p>
          <small>
            Check that the backend is running and that the file’s Scryfall
            IDs are valid, then try again.
          </small>
        </div>
      )}
      <div className="modal-actions">
        <button
          type="button"
          className="secondary-button"
          onClick={onClose}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={handleImport}
          disabled={busy || !hasWork}
        >
          {busy
            ? "Importing..."
            : !plan
              ? "Import copies"
              : !hasWork
                ? "Nothing to import"
                : plan.newCopies === 0
                  ? `Delete ${plural(deleteCount, "copy", "copies")}`
                  : deleteCount > 0
                    ? `Import ${plural(plan.newCopies, "copy", "copies")}, delete ${deleteCount.toLocaleString(APP_LOCALE)}`
                    : `Import ${plural(plan.newCopies, "copy", "copies")}`}
        </button>
      </div>
    </Modal>
  );
}
