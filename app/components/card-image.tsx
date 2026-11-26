import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";

// Scryfall's "normal" and "small" image sizes, both in the 63 × 88 card ratio.
const CARD_IMAGE_SIZES = {
  normal: { width: 488, height: 680 },
  small: { width: 146, height: 204 },
} as const;

type CardImageProps = {
  src: string | null | undefined;
  alt?: string;
  size?: keyof typeof CARD_IMAGE_SIZES;
  className?: string;
  loading?: "lazy" | "eager";
  style?: CSSProperties;
  /** Rendered instead when there is no image. */
  fallback?: ReactNode;
};

/** A card image from Scryfall, served as-is (Scryfall already sizes them). */
export function CardImage({
  src,
  alt = "",
  size = "normal",
  className,
  loading,
  style,
  fallback = null,
}: CardImageProps) {
  if (!src) {
    return fallback;
  }
  return (
    <Image
      className={className}
      src={src}
      alt={alt}
      {...CARD_IMAGE_SIZES[size]}
      loading={loading}
      style={style}
      unoptimized
    />
  );
}

/** Stand-in for a card without image: its initial and an optional line. */
export function CardPlaceholder({
  name,
  detail,
}: {
  name: string;
  detail?: string;
}) {
  return (
    <span className="card-placeholder">
      <span>{name.slice(0, 1)}</span>
      {detail !== undefined && <small>{detail}</small>}
    </span>
  );
}
