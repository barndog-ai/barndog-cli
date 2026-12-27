import { cn } from "@/lib/utils";

// Both reference their file, so its paths aren't in the page twice. The parts
// that aren't red take this color, which keeps them readable on either theme.
const ink = "shrink-0 text-(--logo-ink)";

/** BarnDog's logotype: the mark and the name. */
export function Logo({ className = "h-6" }: { className?: string }) {
  return (
    <svg
      viewBox="187 242 1410 352"
      role="img"
      aria-label="BarnDog"
      className={cn("w-auto", ink, className)}
    >
      <use href="/barndog-logo.svg#logo" />
    </svg>
  );
}

/** The mark alone, where the name doesn't fit. */
export function LogoMark({ className = "h-6" }: { className?: string }) {
  return (
    <svg
      viewBox="187 242 352 352"
      role="img"
      aria-label="BarnDog"
      className={cn("w-auto", ink, className)}
    >
      <use href="/barndog-icon.svg#icon" />
    </svg>
  );
}
