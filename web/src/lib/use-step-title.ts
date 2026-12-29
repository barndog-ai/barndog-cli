import { useEffect, useRef } from "react";

/**
 * A ref for the title of a dialog's current step. When the step changes, the
 * control that had the keyboard's focus is gone, so the new title takes it and
 * a screen reader says where the person is.
 */
export function useStepTitle(step: unknown) {
  const title = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);

  useEffect(() => {
    if (shown.current !== step) {
      shown.current = step;
      title.current?.focus();
    }
  }, [step]);

  return title;
}
