/**
 * `skills update` / `hooks update`: shows what the repos of imported assets
 * have changed since, then takes it.
 */
import { useState, type ReactNode } from "react";
import { IconRefresh } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Disclosure } from "./disclosure";
import { BusyButton } from "./busy-button";
import { FixSteps } from "./fix-steps";
import { ErrorState } from "./load-state";
import { Message } from "./message";
import { RequestDialog } from "./request-dialog";
import { useDialogRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { countOrName, kinds, plural } from "@/lib/labels";
import { useRoute } from "@/lib/queries";

type PackageKind = "skill" | "hook";

type Check = Output<"checkImports">[number];

type Compared = Extract<Check, { type: "compared" }>;

type Problem = Extract<Check, { type: "problem" }>;

export function UpdateImportedButton({ kind }: { kind: PackageKind }) {
  const [checking, setChecking] = useState<PackageKind | null>(null);
  const close = () => setChecking(null);

  return (
    <>
      <Button variant="outline" onClick={() => setChecking(kind)}>
        <IconRefresh data-icon="inline-start" />
        Check for updates
      </Button>
      <RequestDialog request={checking} onClose={close} className="sm:max-w-lg">
        {(checked) => <Updates kind={checked} onDone={close} />}
      </RequestDialog>
    </>
  );
}

function Updates({ kind, onDone }: { kind: PackageKind; onDone: () => void }) {
  const words = kinds[kind];
  const checks = useRoute("checkImports", { kind }, { fresh: true });
  const { busy, submit } = useDialogRun(onDone);
  // One that hasn't changed there has nothing to take.
  const updates = (checks.data ?? []).filter(
    (check): check is Compared =>
      check.type === "compared" && check.changes.length > 0,
  );

  const problems = (checks.data ?? []).filter(
    (check): check is Problem => check.type === "problem",
  );

  const names = updates.map((update) => update.name);
  const update = () =>
    void submit(
      "updateImported",
      { kind, names },
      {
        pending: `Updating ${countOrName(names, words)}…`,
        done: ({ updated }) =>
          updated.length
            ? `Updated ${countOrName(updated, words)}`
            : "Already up to date",
      },
    );

  let body: ReactNode;
  if (checks.isPending) {
    body = (
      <div className="space-y-2" aria-label="Checking for updates">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  } else if (checks.isError) {
    body = (
      <ErrorState error={checks.error} retry={() => void checks.refetch()} />
    );
  } else {
    body = (
      <>
        {updates.length ? <UpdateList updates={updates} /> : null}
        {problems.length ? <ProblemList problems={problems} /> : null}
        {updates.length || problems.length ? null : (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-pretty text-muted-foreground">
            {checks.data.length
              ? `Every ${words.one} you added from a repo is up to date.`
              : `No ${words.many} to update. Only ones added from a repo, and not as a fork, have updates.`}
          </p>
        )}
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Updates for added {words.many}</DialogTitle>
        <DialogDescription>
          {words.many} you added from a repo can take its latest version.
          Nothing changes until you update.
        </DialogDescription>
      </DialogHeader>
      {body}
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={busy}>
          Close
        </Button>
        {updates.length ? (
          <BusyButton busy={busy} onClick={update}>
            Update {plural(updates.length, words.one, words.many)}
          </BusyButton>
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

function UpdateList({ updates }: { updates: Compared[] }) {
  return (
    <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
      {updates.map((update) => (
        <li key={update.name} className="p-1">
          <Disclosure
            title={
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-sm font-medium">
                  {update.name}
                </span>
                <span className="shrink-0 text-xs font-normal text-muted-foreground">
                  {plural(update.changes.length, "file")}, to{" "}
                  <span className="font-mono">{update.commit.slice(0, 7)}</span>
                </span>
              </span>
            }
          >
            <ul className="space-y-1 px-2">
              {update.changes.map((change) => (
                <li key={change.path} className="font-mono text-xs break-all">
                  <span className={changeTone[change.kind]}>
                    {changeMark[change.kind]}
                  </span>{" "}
                  {change.path}
                </li>
              ))}
            </ul>
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

/** The ones that can't be compared, such as one edited by hand, and what to do. */
function ProblemList({ problems }: { problems: Problem[] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Couldn't check</h3>
      <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
        {problems.map(({ name, problem, fix }) => (
          <li key={name} className="space-y-2 px-3 py-2.5">
            <p className="text-sm">
              <span className="font-medium">{name}</span>
              <span className="block text-pretty text-muted-foreground">
                <Message text={problem} />
              </span>
            </p>
            <FixSteps fix={fix} />
          </li>
        ))}
      </ul>
    </section>
  );
}
