import { cn } from "@/lib/utils";

/** BarnDog's mark: a barn roof over a door, in the brand red. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden
      className={cn("rounded-lg", className)}
    >
      <rect width="32" height="32" rx="8" fill="var(--brand)" />
      <path
        d="M8 15.5 16 9l8 6.5V23a1 1 0 0 1-1 1h-4.5v-5.5h-5V24H9a1 1 0 0 1-1-1z"
        fill="none"
        stroke="white"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
