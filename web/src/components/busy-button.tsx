import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * A button whose action is running while `busy`: it spins and ignores presses,
 * but keeps the keyboard's focus, which a disabled button would drop.
 */
export function BusyButton({
  busy,
  disabled = false,
  className,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & {
  busy: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      {...props}
      disabled={busy || disabled}
      focusableWhenDisabled={busy}
      className={cn(
        "aria-disabled:pointer-events-none aria-disabled:opacity-50",
        className,
      )}
    >
      {busy ? <Spinner data-icon="inline-start" /> : null}
      {children}
    </Button>
  );
}
