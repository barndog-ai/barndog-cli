/**
 * `skills update` / `hooks update`: shows what newer commits the repos of
 * imported assets have, then takes them.
 */
import { useState } from "react";
import type { ReactNode } from "react";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "./load-state";
import { useRun } from "@/lib/actions";
import { useRoute } from "@/lib/queries";
import { kinds, plural } from "@/lib/labels";

export function UpdateImportedButton({ kind }: { kind: "skill" | "hook" }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <RefreshCwIcon data-icon="inline-start" />
        Check for updates
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          {open ? (
            <UpdatePreview kind={kind} onDone={() => setOpen(false)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function UpdatePreview({
  kind,
  onDone,
}: {
  kind: "skill" | "hook";
  onDone: () => void;
}) {
  const words = kinds[kind];
  const preview = useRoute("updateImported", { kind, dryRun: true });
  const run = useRun();
  // Every imported asset comes back; only those with changes have an update.
  const updates = (preview.data ?? []).filter(
    (update) => update.changes.length,
  );

  const apply = async (force: boolean) => {
    onDone();
    await run(
      "updateImported",
      { kind, force },
      {
        pending: `Updating ${words.many}…`,
        done: (result) =>
          `Updated ${plural(result.length, words.one, words.many)}`,
      },
    );
  };

  let body: ReactNode;
  if (preview.isPending) {
    body = (
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  } else if (preview.isError) {
    body = (
      <ErrorState error={preview.error} retry={() => void preview.refetch()} />
    );
  } else if (updates.length) {
    body = (
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
        {updates.map((update) => (
          <li key={update.name} className="px-3 py-2.5">
            <details>
              <summary className="flex cursor-pointer items-baseline justify-between gap-3">
                <span className="text-sm font-medium">{update.name}</span>
                <span className="text-xs text-muted-foreground">
                  {plural(update.changes.length, "file")} · to{" "}
                  <span className="font-mono">{update.commit.slice(0, 7)}</span>
                </span>
              </summary>
              <ul className="mt-2 space-y-1">
                {update.changes.map((change) => (
                  <li key={change.path} className="font-mono text-xs">
                    <span className={changeTone[change.kind]}>
                      {changeMark[change.kind]}
                    </span>{" "}
                    {change.path}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    );
  } else {
    body = (
      <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Every {words.one} you added from a repo is up to date.
      </p>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Updates for added {words.many}</DialogTitle>
        <DialogDescription>
          {words.many} you added from a repo with “Update when I ask” can take
          the repo's latest version. Nothing changes until you update.
        </DialogDescription>
      </DialogHeader>
      {body}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Close
        </Button>
        {updates.length ? (
          <Button onClick={() => void apply(false)}>
            Update {plural(updates.length, words.one, words.many)}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

const changeMark = { added: "+", deleted: "−", modified: "~" } as const;
const changeTone = {
  added: "text-success",
  deleted: "text-destructive",
  modified: "text-info",
} as const;
