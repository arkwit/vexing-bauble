"use client";

import Link from "next/link";

type PageErrorProps = {
  error: unknown;
  retry: () => void;
};

// A page that could not be built, mostly because the backend was not
// reachable: it restarts after every update on the Raspberry Pi. Pages come
// from the router cache for an hour (staleTimes in next.config.ts), a failed
// one too, so "Try again" asks the server for the page anew rather than
// showing the cached failure.
export default function PageError({ error, retry }: PageErrorProps) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <main className="app-shell loading-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Vexing Bauble home">
          <span className="brand-mark">V</span>
          <span>VEXING BAUBLE</span>
        </Link>
      </header>
      <section className="hero">
        <div>
          <p className="eyebrow">THE COLLECTION</p>
          <h1>Could not load this page</h1>
          <p className="hero-description" role="alert">
            The backend may be restarting after an update. Try again in a
            moment.
            {digest && ` (Error ${digest})`}
          </p>
        </div>
        <div className="hero-actions">
          <button className="primary-button" type="button" onClick={() => retry()}>
            Try again
          </button>
        </div>
      </section>
    </main>
  );
}
