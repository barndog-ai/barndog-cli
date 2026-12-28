import type { ReactNode } from "react";
import { IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";

/**
 * What can be done with the rows chosen in a list. It sticks to the bottom of
 * the window over a long list, and ends up below the list's last row, so it
 * never hides one for good.
 */
export function SelectionBar({
  label,
  onClear,
  children,
}: {
  /** How many are chosen: "3 selected". */
  label: string;
  onClear: () => void;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="selection-bar"
      className="pointer-events-none sticky bottom-4 z-20 mt-4 flex justify-center animate-in fade-in-0 slide-in-from-bottom-2 duration-200 ease-(--ease-out)"
    >
      <div
        role="toolbar"
        aria-label="Chosen rows"
        className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-xl border bg-popover p-1.5 pl-3 text-sm shadow-lg"
      >
        <span data-numeric className="pr-2 font-medium whitespace-nowrap">
          {label}
        </span>
        {children}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Clear selection"
          onClick={onClear}
        >
          <IconX />
        </Button>
      </div>
    </div>
  );
}
