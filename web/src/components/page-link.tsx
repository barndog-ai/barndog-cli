import type { ComponentProps, MouseEvent } from "react";
import { navigate } from "@/lib/router";

/** The mouse wheel, which opens a link in a new tab (`MouseEvent.button`). */
const MIDDLE_BUTTON = 1;

/**
 * A link to one of the app's pages. This tab keeps the run's token in its
 * session storage, which a new tab gets only when the page itself opens it, so
 * a click that asks for a new tab opens it from here.
 */
export function PageLink({
  to,
  onNavigate,
  ...props
}: Omit<ComponentProps<"a">, "href" | "onClick" | "onAuxClick"> & {
  to: string;
  /** Runs once this tab shows the page, such as to close the menu it's in. */
  onNavigate?: () => void;
}) {
  const open = (event: MouseEvent, newTab: boolean) => {
    event.preventDefault();
    if (newTab) {
      window.open(to, "_blank");
    } else {
      navigate(to);
      onNavigate?.();
    }
  };

  return (
    <a
      {...props}
      href={to}
      onClick={(event) =>
        open(event, event.metaKey || event.ctrlKey || event.shiftKey)
      }
      onAuxClick={(event) => {
        if (event.button === MIDDLE_BUTTON) {
          open(event, true);
        }
      }}
    />
  );
}
