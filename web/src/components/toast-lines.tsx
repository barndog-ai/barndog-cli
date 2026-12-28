import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** One line of a message under its title, and the link that acts on it. */
export type ToastLine = {
  text: ReactNode;
  /** Something the person should deal with. */
  warn?: boolean;
  link?: { label: string; onClick: () => void };
};

/** Each thing a message says on its own line, with its link in the text. */
export function ToastLines({ lines }: { lines: readonly ToastLine[] }) {
  return lines.map(({ text, warn, link }, index) => (
    <span key={index} className={cn("block", warn && "text-warning")}>
      {text}
      {link ? (
        <>
          {" "}
          <Button
            variant="link"
            onClick={link.onClick}
            className="inline h-auto border-0 p-0 whitespace-normal text-foreground underline"
          >
            {link.label}
          </Button>
        </>
      ) : null}
    </span>
  ));
}
