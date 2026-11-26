"use client";

import type { ReactNode } from "react";
import { CardImage, CardPlaceholder } from "./card-image";

export type VersionOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

/** Colors the badge (and dims the image for "inactive"); see globals.css. */
export type VersionTone = "positive" | "warning" | "neutral" | "inactive";

type VersionPickerProps = {
  /** Card name as shown, e.g. "Sol Ring (2/3)". */
  label: string;
  cardName: string;
  imageUri: string | null | undefined;
  /** Second line, e.g. set name and collector number of the shown version. */
  detail: ReactNode;
  badge?: ReactNode;
  tone?: VersionTone;
  options: VersionOption[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
};

/**
 * A card image with a dropdown of its versions underneath, in the style of
 * mtgprint.net. Lay several out in a `.version-picker-grid`.
 */
export default function VersionPicker({
  label,
  cardName,
  imageUri,
  detail,
  badge,
  tone,
  options,
  value,
  onChange,
  disabled = false,
}: VersionPickerProps) {
  return (
    <figure className="version-picker" data-tone={tone}>
      <div className="version-picker-art">
        <CardImage
          className="card-art"
          src={imageUri}
          alt={cardName}
          fallback={<CardPlaceholder name={cardName} />}
        />
        {badge && <span className="version-picker-badge">{badge}</span>}
      </div>
      <figcaption>
        <strong title={label}>{label}</strong>
        <small>{detail}</small>
        <select
          aria-label={`Version for ${label}`}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          ))}
        </select>
      </figcaption>
    </figure>
  );
}
