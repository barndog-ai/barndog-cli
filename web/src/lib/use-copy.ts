import { useState } from "react";

/** How long "Copied" stays before the button is ready again. */
const COPIED_MS = 1500;

/** Copies text, and says so only when the browser really did. */
export function useCopy() {
  const [copied, setCopied] = useState(false);

  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return false;
    }

    setCopied(true);
    window.setTimeout(() => setCopied(false), COPIED_MS);

    return true;
  };

  return { copied, copy };
}
