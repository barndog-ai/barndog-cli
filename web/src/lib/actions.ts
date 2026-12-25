/**
 * Runs a change the way the CLI does, and tells the person what happened:
 * a change that would undo their exclusions asks first (as `--overrides`
 * would), every sync ends in a toast that says what changed, and a clash or
 * missing variable it leaves behind offers the way to fix it.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "@/components/ui/toast";
import { ApiError, call, type Input, type Output, type RouteName } from "./api";
import { createStore } from "./store";
import { summarize } from "./sync-summary";
import type { SyncEvent } from "./labels";

type Outcome = Output<"changeAssets">;

export type Conflict = Extract<
  Outcome,
  { status: "decision-required" }
>["conflicts"][number];

export type Resolution = NonNullable<Input<"changeAssets">["resolution"]>;

/** The open override question, answered by `DecisionDialog`. */
export const decisionRequest = createStore<{
  conflicts: readonly Conflict[];
  answer: (resolution: Resolution | null) => void;
} | null>(null);

type ClashEvent = Extract<SyncEvent, { type: "clash" }>;

/** A finished sync: what the toast said, and every event behind it. */
type SyncDetails = { title: string; events: readonly SyncEvent[] };

/** The clash the rename dialog is resolving. */
export const clashRequest = createStore<ClashEvent | null>(null);

/** The last sync's full report, shown on request. */
export const syncReport = createStore<SyncDetails | null>(null);

/** A clash is the step to take next; otherwise the report, when there is one. */
function syncAction(
  clash: ClashEvent | undefined,
  details: SyncDetails | null,
) {
  if (clash) {
    return { label: "Resolve", onAction: () => clashRequest.set(clash) };
  }

  if (details) {
    return { label: "Details", onAction: () => syncReport.set(details) };
  }

  return undefined;
}

function askDecision(conflicts: readonly Conflict[]) {
  return new Promise<Resolution | null>((resolve) => {
    decisionRequest.set({
      conflicts,
      answer: (resolution) => {
        decisionRequest.set(null);
        resolve(resolution);
      },
    });
  });
}

function eventsOf(output: unknown): SyncEvent[] | null {
  if (typeof output !== "object" || output === null) {
    return null;
  }

  if ("events" in output && Array.isArray(output.events)) {
    return output.events as SyncEvent[];
  }

  return null;
}

function isDecision(
  output: unknown,
): output is Extract<Outcome, { status: "decision-required" }> {
  return (
    typeof output === "object" &&
    output !== null &&
    "status" in output &&
    output.status === "decision-required"
  );
}

export function errorText(error: unknown) {
  if (error instanceof ApiError) {
    return { title: error.message, fix: error.fix ?? error.command };
  }

  return {
    title: error instanceof Error ? error.message : String(error),
    fix: undefined,
  };
}

export function toastError(error: unknown, id?: string) {
  const { title, fix } = errorText(error);
  const options = {
    title,
    description: fix ? `Fix: ${fix}` : undefined,
    type: "error" as const,
    duration: 8000,
  };

  if (id) {
    toast.update(id, options);
  } else {
    toast(options);
  }
}

/** Tells the person what a sync did, and offers the next step it left. */
function reportSync(id: string, done: string, events: readonly SyncEvent[]) {
  const summary = summarize(events);
  const details = { title: done, events };
  const problems = [
    summary.clashes.length &&
      `${summary.clashes.length} name ${summary.clashes.length === 1 ? "clash" : "clashes"} skipped`,
    summary.invalid.length && `${summary.invalid.length} invalid`,
    summary.unset.length &&
      `${summary.unset.length} variable${summary.unset.length === 1 ? "" : "s"} without a value`,
  ].filter(Boolean);

  const [clash] = summary.clashes;
  toast.update(id, {
    title: done,
    description: problems.length
      ? `${summary.headline} ${problems.join(", ")}.`
      : summary.headline,
    type: problems.length ? "warning" : "success",
    duration: problems.length ? 10000 : 4000,
    action: syncAction(clash, events.length ? details : null),
  });
}

export type RunOptions<K extends RouteName> = {
  /** Shown while it runs: "Disabling 3 Skills…". */
  pending: string;
  /** Shown when it's done: "Disabled 3 Skills". */
  done: string | ((output: Output<K>) => string);
  /** Stay quiet on success; the caller shows the result itself. */
  silent?: boolean;
};

/** A function that runs one route and reports it; resolves to null when cancelled or failed. */
export function useRun() {
  const queries = useQueryClient();

  return useCallback(
    async <K extends RouteName>(
      route: K,
      input: Input<K>,
      options: RunOptions<K>,
    ): Promise<Output<K> | null> => {
      const id = options.silent
        ? undefined
        : toast.loading({ title: options.pending, duration: 0 });

      try {
        let output = await call(route, input);
        if (isDecision(output)) {
          if (id) {
            toast.dismiss(id);
          }

          const resolution = await askDecision(output.conflicts);
          if (!resolution) {
            toast({ title: "Cancelled; nothing was changed.", duration: 3000 });

            return null;
          }

          output = await call(route, { ...input, resolution });
        }

        await queries.invalidateQueries();
        const done =
          typeof options.done === "function"
            ? options.done(output)
            : options.done;

        const events = eventsOf(output);
        if (id && events) {
          reportSync(id, done, events);
        } else if (id) {
          toast.update(id, { title: done, type: "success", duration: 4000 });
        }

        return output;
      } catch (error) {
        toastError(error, id);
        await queries.invalidateQueries();

        return null;
      }
    },
    [queries],
  );
}
