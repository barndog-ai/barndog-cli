import { Fragment, useState, type ReactNode } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * A dialog about one request, such as the asset to rename: open while there is
 * one, and still showing it while it closes. Its contents mount anew for every
 * request, so a form starts empty. In a short window it scrolls, so its buttons
 * stay in reach. It focuses the first control itself: one with React's
 * `autoFocus` would keep it from returning focus once it closes.
 */
export function RequestDialog<T>({
  request,
  onClose,
  className,
  initialFocus,
  children,
}: {
  request: T | null;
  onClose: () => void;
  className: string;
  /** A selector for the control to start at, when it isn't the first. */
  initialFocus?: string;
  children: (request: T) => ReactNode;
}) {
  const [shown, setShown] = useState({ request, turn: 0 });
  if (request !== null && request !== shown.request) {
    setShown({ request, turn: shown.turn + 1 });
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={cn(
          "max-h-[calc(100dvh-2rem)] grid-cols-1 overflow-y-auto overscroll-contain",
          // A long title wraps before it reaches the close button.
          "**:data-[slot=dialog-title]:pr-7 **:data-[slot=dialog-title]:leading-snug",
          className,
        )}
        initialFocus={initialFocus}
      >
        {shown.request === null ? null : (
          <Fragment key={shown.turn}>{children(shown.request)}</Fragment>
        )}
      </DialogContent>
    </Dialog>
  );
}
