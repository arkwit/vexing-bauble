"use client";

import type { ReactNode } from "react";

type ModalProps = {
  /** id of the title element, referenced by aria-labelledby. */
  titleId: string;
  eyebrow: ReactNode;
  title: ReactNode;
  /** Extra class on the dialog, e.g. "add-modal" for its width and layout. */
  className?: string;
  backdropClassName?: string;
  closeLabel?: string;
  /** While true, neither the close button nor a backdrop click closes it. */
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** Dialog frame: backdrop, header with eyebrow, title and close button. */
export default function Modal({
  titleId,
  eyebrow,
  title,
  className,
  backdropClassName,
  closeLabel = "Close",
  busy = false,
  onClose,
  children,
}: ModalProps) {
  return (
    <div
      className={["modal-backdrop", backdropClassName].filter(Boolean).join(" ")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <section
        className={["modal", className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="modal-header">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h2 id={titleId}>{title}</h2>
          </div>
          <button
            type="button"
            className="modal-close"
            aria-label={closeLabel}
            onClick={onClose}
            disabled={busy}
          >
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
