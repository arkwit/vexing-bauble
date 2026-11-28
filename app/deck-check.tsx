"use client";

import type { FormatIssue, FormatRules } from "./deck-format";

type DeckCheckProps = {
  /** The deck's format as typed; null or unknown: no check. */
  format: string | null;
  rules: FormatRules | null;
  issues: FormatIssue[];
};

/** Whether the deck is legal in its format, and if not, why (AP 3.3). */
export default function DeckCheck({ format, rules, issues }: DeckCheckProps) {
  if (!rules) {
    return (
      <p className="deck-check unknown">
        {format
          ? `No format check for “${format}”. Formats checked are Commander, Brawl, Oathbreaker, Standard, Pioneer, Modern, Legacy, Vintage, Pauper and the like.`
          : "Give the deck a format (Manage locations › edit the deck), e.g. Commander or Modern, to check it."}
      </p>
    );
  }
  if (issues.length === 0) {
    return (
      <p className="deck-check ok" role="status">
        <span aria-hidden="true">✓</span> Fits {rules.label}:{" "}
        {rules.maxCards === rules.minCards
          ? `${rules.minCards} cards`
          : `at least ${rules.minCards} cards`}
        , {rules.maxCopies === 1 ? "singleton" : `at most ${rules.maxCopies} copies`}
        {rules.commander ? ", within the commander's colors" : ""}, all cards legal.
      </p>
    );
  }
  const errors = issues.filter((issue) => issue.severity === "error").length;
  return (
    <div className="deck-check problems" role="status">
      <strong>
        {errors > 0
          ? `Not legal in ${rules.label}: ${errors} ${errors === 1 ? "problem" : "problems"}`
          : `${rules.label}: one thing to check`}
      </strong>
      <ul>
        {issues.map((issue) => (
          <li key={issue.kind} className={issue.severity}>
            <span className="deck-check-icon" aria-hidden="true">
              {issue.severity === "error" ? "✕" : "!"}
            </span>
            <span>
              <span className="visually-hidden">
                {issue.severity === "error" ? "Problem: " : "Note: "}
              </span>
              {issue.title}
              {issue.cards.length > 0 && (
                <small>
                  {issue.cards.map((card) => `${card.name} (${card.detail})`).join(" · ")}
                </small>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
