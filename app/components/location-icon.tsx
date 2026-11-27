// What a storage location is, and a small icon for each kind of place.

export const STORAGE_TYPES = [
  { value: "binder", label: "Binder" },
  { value: "box", label: "Box" },
  { value: "deck_box", label: "Deck box" },
  { value: "other", label: "Other" },
] as const;

export type StorageType = (typeof STORAGE_TYPES)[number]["value"];

export function storageTypeLabel(type: string | null | undefined) {
  return STORAGE_TYPES.find((option) => option.value === type)?.label ?? "Other";
}

/** "Binder", "Deck", "Lent out", … */
export function locationTypeLabel(location: {
  kind: string;
  storage_type?: string | null;
}) {
  if (location.kind === "deck") {
    return "Deck";
  }
  if (location.kind === "lent") {
    return "Lent out";
  }
  return storageTypeLabel(location.storage_type);
}

type LocationIconProps = {
  /** "storage" (default), "deck" or "lent". */
  kind?: string;
  storageType?: string | null;
  color?: string;
  className?: string;
};

function shapes(kind: string, storageType: string | null | undefined) {
  if (kind === "lent") {
    // A card handed on: an arrow out of an open hand.
    return (
      <>
        <rect x="2" y="3" width="6.5" height="9" rx="1" />
        <path d="M10 7.5h4.25M12.25 5.25l2 2.25-2 2.25" />
      </>
    );
  }
  if (kind === "deck") {
    // Two cards, one behind the other.
    return (
      <>
        <rect x="2.5" y="4" width="7.5" height="10" rx="1" />
        <path d="M6 4V3a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H10" />
      </>
    );
  }
  switch (storageType) {
    case "binder":
      // A ring binder: cover, spine and rings.
      return (
        <>
          <rect x="3" y="1.75" width="10" height="12.5" rx="1.25" />
          <path d="M6 1.75v12.5M2 5h2.5M2 8h2.5M2 11h2.5" />
        </>
      );
    case "box":
      // A storage box with its lid.
      return (
        <>
          <rect x="1.75" y="3" width="12.5" height="3" rx="0.75" />
          <path d="M2.75 6v6.25a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1V6M6.5 8.75h3" />
        </>
      );
    case "deck_box":
      // An upright deck box with a flap.
      return (
        <>
          <rect x="4" y="1.75" width="8" height="12.5" rx="1" />
          <path d="M4 5.25h8M7 5.25v1.5h2v-1.5" />
        </>
      );
    default:
      // A tag.
      return (
        <>
          <path d="M2 2.75v4.5l6.75 6.75 5.25-5.25L7.25 2H2.75a.75.75 0 0 0-.75.75z" />
          <circle cx="5" cy="5" r="1" />
        </>
      );
  }
}

export default function LocationIcon({
  kind = "storage",
  storageType,
  color,
  className,
}: LocationIconProps) {
  return (
    <svg
      className={`location-icon${className ? ` ${className}` : ""}`}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke={color ?? "currentColor"}
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes(kind, storageType)}
    </svg>
  );
}
