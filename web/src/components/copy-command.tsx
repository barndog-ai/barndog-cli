import { useRef } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useCopy } from "@/lib/use-copy";
import { cn } from "@/lib/utils";

/** A shell command to run in a terminal, with a copy button. */
export function CopyCommand({
  command,
  className,
}: {
  command: string;
  className?: string;
}) {
  const { copied, copy } = useCopy();
  const text = useRef<HTMLElement>(null);

  // A browser that refuses leaves the command selected, ready to copy by hand.
  const copyOrSelect = async () => {
    if (!(await copy(command)) && text.current) {
      window.getSelection()?.selectAllChildren(text.current);
    }
  };

  return (
    <div
      className={cn(
        "group/copy flex min-w-0 items-center gap-2 rounded-md border bg-muted/50 py-1 pr-1 pl-2.5 font-mono text-xs",
        className,
      )}
    >
      <span aria-hidden className="text-muted-foreground select-none">
        $
      </span>
      <code ref={text} className="min-w-0 flex-1 truncate" title={command}>
        {command}
      </code>
      <button
        type="button"
        onClick={() => void copyOrSelect()}
        aria-label={copied ? "Copied" : "Copy command"}
        className="grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {copied ? (
          <CheckIcon className="size-3.5 text-success" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
      </button>
    </div>
  );
}
