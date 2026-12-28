import { IconArrowRight } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { useSync } from "@/lib/actions";
import { fixParts, pageFor, SYNC_COMMAND, type Fix } from "@/lib/fix";
import { navigate, usePath } from "@/lib/router";
import { cn } from "@/lib/utils";
import { CopyCommand } from "./copy-command";

/** Does here what a command does: syncs, or opens the page for it. Nothing when only a terminal can. */
function FixButton({ command }: { command: string }) {
  const path = usePath();
  const sync = useSync();
  const page = pageFor(command);
  if (command === SYNC_COMMAND) {
    return (
      <Button variant="outline" size="sm" onClick={() => void sync()}>
        Sync now
      </Button>
    );
  }

  return page && page.path !== path ? (
    <Button variant="outline" size="sm" onClick={() => navigate(page.path)}>
      Open {page.name}
      <IconArrowRight data-icon="inline-end" />
    </Button>
  ) : null;
}

/** How to fix something: what to do in words, the command to run, or both. */
export function FixSteps({
  className,
  linked = false,
  ...given
}: Fix & {
  className?: string;
  /**
   * Offers to fix it here, when this app can. Not for a dialog, which would
   * stay open over the page that opens.
   */
  linked?: boolean;
}) {
  const { fix, command } = fixParts(given);
  if (!fix && !command) {
    return null;
  }

  return (
    <div className={cn("space-y-1.5", className)}>
      {fix ? (
        <p className="text-sm text-pretty">
          <span className="text-muted-foreground">Fix: </span>
          {fix}
        </p>
      ) : null}
      {command ? (
        <div className="flex flex-wrap items-center gap-2">
          <CopyCommand
            command={command}
            className="max-w-xl min-w-[min(100%,18rem)] flex-1"
          />
          {linked ? <FixButton command={command} /> : null}
        </div>
      ) : null}
    </div>
  );
}
