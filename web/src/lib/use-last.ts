import { useState } from "react";

/**
 * The value, or the last one there was once it's null: a dialog that opens
 * for a request keeps showing it while it closes, instead of going blank.
 */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) {
    setLast(value);
  }

  return value ?? last;
}
