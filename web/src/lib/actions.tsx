/**
 * Runs a change the way the CLI does, and tells the person what happened:
 * a change that would undo their exclusions asks first (as `--overrides`
 * would), every sync ends in a toast that says what changed, and a clash or
 * missing variable it leaves behind offers the way to fix it.
 */
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ToastOptions } from "@ui-sdk/react/toast";
import { Message } from "@/components/message";
import { toast } from "@/components/ui/toast";
import { ApiError, call, type Input, type Output, type RouteName } from "./api";
import { fixParts, pageFor, SYNC_COMMAND, type Fix } from "./fix";
import { navigate } from "./router";
import { createStore } from "./store";
import { summarize, type AnyClash, type SyncSummary } from "./sync-summary";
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

/** The clash the clash dialog is resolving. */
export const clashRequest = createStore<AnyClash | null>(null);

/** Everything a change did or left to do, one row each; shown on request. */
export type Report = { title: string; summary: string; rows: string[] };

/** The report `ReportDialog` shows. */
export const reportRequest = createStore<Report | null>(null);

/** The page that sets the values MCP servers need. */
const VARIABLES_PATH = "/variables";

/** Long enough to read a problem and reach its button. */
const PROBLEM_MS = 10_000;

const SUCCESS_MS = 4000;

/**
 * Changes that can touch many assets at once: their message counts them. Any
 * other change names what it did in its title.
 */
const countedRoutes: ReadonlySet<RouteName> = new Set([
  "sync",
  "installSet",
  "installSetAssets",
  "changeSet",
  "changeHarnesses",
]);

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

/** What the sync that ended a change did; nothing for a change without one. */
function eventsOf(output: unknown): SyncEvent[] {
  return typeof output === "object" &&
    output !== null &&
    "events" in output &&
    Array.isArray(output.events)
    ? (output.events as SyncEvent[])
    : [];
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

/** What failed, and how to fix it when that's known. */
export function errorText(error: unknown): { title: string } & Fix {
  if (error instanceof ApiError) {
    return { title: error.message, ...fixParts(error) };
  }

  return { title: error instanceof Error ? error.message : String(error) };
}

type Result = ToastOptions<ReactNode>;

/**
 * Turns the "Installing…" message into its result. When that message is gone,
 * because the person closed it or a question took its place, the result still
 * shows, on its own.
 */
function showResult(id: string | undefined, result: Result) {
  if (!id || !toast.update(id, result)) {
    toast(result);
  }
}

/** Does here what the command does, or copies it when only a terminal can. */
function fixAction(command: string, sync: () => void): Result["action"] {
  if (command === SYNC_COMMAND) {
    return { label: "Sync now", onAction: sync };
  }

  const page = pageFor(command);
  if (page && page.path !== window.location.pathname) {
    return { label: `Open ${page.name}`, onAction: () => navigate(page.path) };
  }

  // The page already shows what its own command would print.
  if (page?.command === command) {
    return undefined;
  }

  return {
    label: "Copy command",
    // A message's text can't be selected, and a refused copy keeps it open.
    onAction: () => navigator.clipboard.writeText(command),
  };
}

/** Says what failed, turning the message `id` into it, and offers the fix. */
function toastError(error: unknown, sync: () => void, id?: string) {
  const { title, fix, command } = errorText(error);

  showResult(id, {
    title: <Message text={title} />,
    description:
      fix || command ? (
        <>
          Fix: {fix}{" "}
          {command ? (
            <code className="font-mono text-xs break-all text-foreground">
              {command}
            </code>
          ) : null}
        </>
      ) : undefined,
    type: "error",
    duration: PROBLEM_MS,
    action: command ? fixAction(command, sync) : undefined,
  });
}

/** The way on from a change: settle a clash, set missing values, or read the rest. */
function nextStep(
  { problems, clashes }: SyncSummary,
  report: Report,
): Result["action"] {
  const [clash] = clashes;
  if (clash) {
    return { label: "Choose", onAction: () => clashRequest.set(clash) };
  }

  const onlyValues =
    problems.length > 0 && problems.every(({ about }) => about === "value");

  if (onlyValues && window.location.pathname !== VARIABLES_PATH) {
    return { label: "Set values", onAction: () => navigate(VARIABLES_PATH) };
  }

  return report.rows.length
    ? { label: "Details", onAction: () => reportRequest.set(report) }
    : undefined;
}

/** The message still offering to settle a clash. */
let clashMessage: string | undefined;

/** Tells the person what a change did, and offers the next step it left. */
function reportResult(
  id: string,
  result: {
    route: RouteName;
    done: string;
    events: readonly SyncEvent[];
    notes: readonly string[];
    expected: boolean;
  },
) {
  const { route, done, events } = result;
  const summary = summarize(events);
  const { headline, problems } = summary;
  const counted = countedRoutes.has(route);
  const notes = [...result.notes, ...summary.notices];
  const sentences = [
    ...(counted ? [headline] : []),
    ...(problems.length ? [`${problems.map((p) => p.text).join(", ")}.`] : []),
    ...notes.slice(0, 1),
  ];

  const troubled =
    problems.length > 0 ||
    summary.notices.length > 0 ||
    (result.notes.length > 0 && !result.expected);

  // A change to one thing says it all in its title, and one note in its description.
  const more = counted || problems.length > 0 || notes.length > 1;

  const [clash] = summary.clashes;
  // A clash waits for an answer, so its message stays until it's closed or the
  // next change says what's left.
  const troubleMs = clash ? Infinity : PROBLEM_MS;
  if (clashMessage && clashMessage !== id) {
    toast.dismiss(clashMessage);
  }

  clashMessage = clash ? id : undefined;

  showResult(id, {
    title: done,
    description: sentences.join(" ") || undefined,
    type: troubled ? "warning" : "success",
    duration: troubled || notes.length ? troubleMs : SUCCESS_MS,
    action: nextStep(summary, {
      title: done,
      summary: headline,
      rows: more ? [...result.notes, ...summary.rows] : [],
    }),
  });

  // Turning a tool on is when it's found to have something of its own.
  if (clash && route === "changeHarnesses") {
    clashRequest.set(clash);
  }
}

export type RunOptions<K extends RouteName> = {
  /** Shown while it runs: "Disabling 3 Skills…". */
  pending: string;
  /** Shown when it's done: "Disabled 3 Skills". */
  done: string | ((output: Output<K>) => string);
  /** What to know about it that no sync event says. */
  notes?: (output: Output<K>) => string[];
  /** The notes say what else happened as asked, not what went wrong. */
  expected?: boolean;
};

/**
 * Marks everything read before a change as out of date. Waits only for the
 * asset lists, which the change's message speaks about: a page's own checks,
 * such as Doctor's, may take much longer.
 */
async function refresh(queries: QueryClient) {
  void queries.invalidateQueries({
    predicate: (query) => query.queryKey[0] !== "state",
  });

  await queries.invalidateQueries({ queryKey: ["state"] });
}

const syncMessages: RunOptions<"sync"> = {
  pending: "Syncing your coding tools…",
  done: "Synced",
};

/** A function that runs one route and reports it; resolves to null when cancelled or failed. */
export function useRun() {
  const queries = useQueryClient();

  return useCallback(
    // Named, so a failed change can offer the sync that fixes it.
    async function run<K extends RouteName>(
      route: K,
      input: Input<K>,
      options: RunOptions<K>,
    ): Promise<Output<K> | null> {
      let id = toast.loading(options.pending);

      try {
        let output = await call(route, input);
        if (isDecision(output)) {
          toast.dismiss(id);
          const resolution = await askDecision(output.conflicts);
          if (!resolution) {
            toast({ title: "Cancelled; nothing was changed.", duration: 3000 });

            return null;
          }

          id = toast.loading(options.pending);
          output = await call(route, { ...input, resolution });
        }

        await refresh(queries);
        const done =
          typeof options.done === "function"
            ? options.done(output)
            : options.done;

        reportResult(id, {
          route,
          done,
          events: eventsOf(output),
          notes: options.notes?.(output) ?? [],
          expected: options.expected ?? false,
        });

        return output;
      } catch (error) {
        toastError(error, () => void run("sync", {}, syncMessages), id);
        void refresh(queries);

        return null;
      }
    },
    [queries],
  );
}

/** Brings the coding tools in line with the selection, as `barndog sync` does. */
export function useSync() {
  const run = useRun();

  return useCallback(() => run("sync", {}, syncMessages), [run]);
}

/** Shows an error of a request that isn't a change, such as a Hook's test run. */
export function useShowError() {
  const sync = useSync();

  return useCallback(
    (error: unknown) => toastError(error, () => void sync()),
    [sync],
  );
}

/**
 * `useRun()` for a dialog: it stays open and busy until the answer is in, so a
 * refusal keeps what was typed, and `onDone` closes it only once the change
 * worked. A dialog the person closed meanwhile isn't closed again, as another
 * may be open in its place.
 */
export function useDialogRun(onDone: () => void) {
  const run = useRun();
  const [busy, setBusy] = useState(false);
  const open = useRef(true);

  useEffect(() => {
    open.current = true;

    return () => {
      open.current = false;
    };
  }, []);

  const submit = async <K extends RouteName>(
    route: K,
    input: Input<K>,
    options: RunOptions<K>,
  ) => {
    setBusy(true);
    const output = await run(route, input, options);
    if (!open.current) {
      return;
    }

    setBusy(false);
    if (output) {
      onDone();
    }
  };

  return { busy, submit };
}
