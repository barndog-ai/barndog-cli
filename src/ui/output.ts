import { unavailableLines } from "./unavailable.js";
import { pathsFor } from "../platform.js";
import type { RuntimeContext } from "../runtime.js";
import { HTTP_STATUS } from "../shared/constants.js";

import { LoginRequiredError } from "../features/auth/transport.js";
import { styleText } from "node:util";
import { basename } from "node:path";
import { isInside } from "../shared/files.js";
import { SetupRequiredError } from "../config/settings.js";
import {
  foreignFixes,
  isUnavailable,
  keptValuesMessage,
  staysMessage,
  type SyncEvent,
  type UnavailableEvent,
} from "../features/environment/events.js";
import type { HookSkip } from "../features/native/requirements.js";
import { variableProblemLines } from "./variable-problems.js";
import { adapters, isHarness } from "../harnesses/registry.js";
import { primary, danger } from "./theme.js";
import {
  bad,
  bold,
  dim,
  heading,
  hint,
  inSentence,
  json,
  ok,
  plural,
  table,
  warn,
} from "./format.js";
import { ApiError } from "@barndog-ai/api-contract";

import { CliError, friendlyHint, friendlyMessage } from "../errors.js";
import { assetKinds } from "../features/asset-kinds/index.js";
import { DecisionRequiredError } from "./decision-error.js";

/**
 * Abbreviates paths inside the current user's home with ~, preserving platform
 * separators.
 */
export function displayPath(path: string, runtime: RuntimeContext): string {
  const { home } = runtime;

  const paths = pathsFor(runtime.platform);
  if (!isInside(home, path, paths)) {
    return path;
  }

  const homeRelative = paths.relative(home, path);

  return homeRelative ? `~${paths.sep}${homeRelative}` : "~";
}

type Action = "installed" | "updated" | "removed" | "unchanged" | "skipped";

type Row = {
  action: Action;
  kind: string;
  name: string;
  harnesses: Set<string>;
  note?: string;
};

const marks: Record<Action, (text: string) => string> = {
  installed: (text) => ok(`+ ${text}`),
  updated: (text) => primary(`~ ${text}`),
  removed: (text) => bad(`- ${text}`),
  unchanged: (text) => dim(`  ${text}`),
  skipped: (text) => warn(`! ${text}`),
};

type Unsupported = Extract<SyncEvent, { type: "unsupported" }>;

/** A Hook skipped in one tool, as a Note cell: `Codex: no implementation`. */
function skipNote(event: Unsupported) {
  const words: Record<HookSkip["type"], string> = {
    "no-implementation": "no implementation",
    "no-command-hooks": "no command hooks",
    "missing-requirement": "missing requirement",
  };

  return `${adapters[event.harness].name}: ${words[event.cause.type]}`;
}

/**
 * Where each newly installed Hook isn't, so a developer learns it when the
 * Hook arrives rather than on every sync.
 */
function installNotes(events: readonly SyncEvent[], rows: Row[]) {
  const skipped = events.filter(
    (event): event is Unsupported => event.type === "unsupported",
  );

  for (const row of rows) {
    if (row.action !== "installed" || row.kind !== "hook") {
      continue;
    }

    const notes = skipped
      .filter((event) => event.name === row.name)
      .map(skipNote);

    if (notes.length) {
      row.note = `Not in ${notes.join(", ")}`;
    }
  }
}

/** Hooks with an implementation for a tool that this machine can't run. */
function cantRun(events: readonly SyncEvent[]) {
  return new Set(
    events.flatMap((event) =>
      event.type === "unsupported" && event.cause.type === "missing-requirement"
        ? [event.name]
        : [],
    ),
  );
}

/** BarnDog's own entries in each tool's configuration, not assets the user manages. */
const internalKinds = new Set(["knowledge", "sync"]);

/** The assets that stay installed although they are no longer shared. */
function keptAssets(event: UnavailableEvent) {
  if (event.type === "lost-access") {
    return [event.asset];
  }

  return event.type === "lost-set" ? event.assets : [];
}

function rows(events: SyncEvent[]): Row[] {
  const byKey = new Map<string, Row>();
  const add = ({
    action,
    kind,
    name,
    harness,
    note,
  }: {
    action: Action;
    kind: string;
    name: string;
    harness?: string;
    note?: string;
  }) => {
    const key = `${action}\0${kind}\0${name}\0${note ?? ""}`;
    const row = byKey.get(key) ?? {
      action,
      kind,
      name,
      harnesses: new Set<string>(),
      note,
    };

    if (isHarness(harness)) {
      row.harnesses.add(adapters[harness].name);
    }

    byKey.set(key, row);
  };

  for (const event of events) {
    if (
      event.type === "disabled" ||
      event.type === "unsupported" ||
      event.type === "notice" ||
      event.type === "kept-values" ||
      event.type === "unset-variable" ||
      event.type === "unassigned-value"
    ) {
      continue;
    }

    if (isUnavailable(event)) {
      for (const { kind, name } of keptAssets(event)) {
        add({
          action: "skipped",
          kind,
          name,
          note: "no longer shared with you",
        });
      }
    } else if (event.type === "invalid") {
      add({
        action: "skipped",
        kind: event.kind,
        name: event.name,
        note: event.reason,
      });
    } else if (event.type === "foreign") {
      add({
        action: "skipped",
        kind: event.kind,
        name: event.name,
        note: `${event.origin}: name taken by one of yours`,
      });
    } else if (event.type === "clash") {
      add({
        action: "skipped",
        kind: event.kind,
        name: event.skipped.name,
        note: `${event.skipped.origin}: name taken by ${inSentence(event.installed.origin)}`,
      });
    } else if (event.type === "native") {
      add({
        action: event.action,
        kind: event.kind,
        name: event.name,
        harness: event.harness,
      });
    } else {
      add({
        action: event.type,
        kind: "skill",
        name: basename(event.link.target),
        harness: event.link.harness,
      });
    }
  }

  const order: Action[] = [
    "installed",
    "updated",
    "removed",
    "skipped",
    "unchanged",
  ];

  const sorted = [...byKey.values()].sort(
    (a, b) =>
      order.indexOf(a.action) - order.indexOf(b.action) ||
      a.kind.localeCompare(b.kind) ||
      a.name.localeCompare(b.name),
  );

  installNotes(events, sorted);

  return sorted;
}

/** The table of changed assets and a blank line after it; nothing when there are none. */
function rowLines(shown: readonly Row[]): string[] {
  if (!shown.length) {
    return [];
  }

  // A clash or invalid asset names no tool; without a Tools cell in any row the column goes.
  const withTools = shown.some((row) => row.harnesses.size > 0);

  return [
    ...table(
      shown.map((row) => [
        marks[row.action](row.action),
        dim(row.kind),
        bold(row.name),
        ...(withTools ? [dim([...row.harnesses].join(", "))] : []),
        row.action === "installed" ? dim(row.note ?? "") : (row.note ?? ""),
      ]),
    ),
    "",
  ];
}

/** One warning for every Hook that can't run, with doctor for the details. */
function cantRunLines(hooks: number): string[] {
  if (!hooks) {
    return [];
  }

  return [
    "",
    `${warn("!")} ${plural(hooks, "Hook")} can't run in a tool ${hooks === 1 ? "it's" : "they're"} written for.`,
    `  ${hint("barndog doctor", "Tip")}${dim("  to see which and why")}`,
  ];
}

/**
 * Returns terminal lines for synchronization events, with optional verbose
 * detail or preview wording.
 */
export function renderSyncOutput(
  events: SyncEvent[],
  runtime: RuntimeContext,
  options: { title?: string; verbose?: boolean; preview?: boolean } = {},
): string[] {
  const all = rows(events);
  const assets = all.filter((row) => !internalKinds.has(row.kind));
  const shown = options.verbose
    ? all
    : assets.filter((row) => row.action !== "unchanged");

  const count = (action: Action) =>
    assets.filter((row) => row.action === action).length;

  // Internal entries stay out of the counts, but a change to one still needs a restart.
  const changed = all.some((row) =>
    ["installed", "updated", "removed"].includes(row.action),
  );

  const broken = cantRun(events);

  const skipped = count("skipped") > 0;

  // Something was left out, read from an old copy or can't run yet, so "up to date" would be untrue.
  const incomplete =
    skipped ||
    broken.size > 0 ||
    events.some((event) => problemTypes.has(event.type));

  const quiet = incomplete
    ? dim("Nothing else changed.")
    : dim("Everything is up to date.");

  const summary = [
    ...(["installed", "updated", "removed", "unchanged"] as const).flatMap(
      (action) => (count(action) ? [`${count(action)} ${action}`] : []),
    ),
    ...(count("skipped") ? [`${count("skipped")} skipped`] : []),
  ].join(", ");

  const output = [
    `\n${heading(options.title ?? "sync")}\n`,
    ...rowLines(shown),
  ];

  // The mark is about the sync itself: other warnings have their own lines below.
  output.push(
    `${skipped ? warn("!") : ok("✔")} ${options.preview ? "Preview" : "Sync complete"}${summary ? ` · ${summary}` : ""}`,
  );

  if (options.preview) {
    output.push(
      changed
        ? hint("barndog sync", "Next") + dim("  to apply these changes")
        : quiet,
    );
  } else {
    output.push(
      changed
        ? dim(
            "A restart of your coding tools may be required to pick up the changes.",
          )
        : quiet,
    );
  }

  output.push(...cantRunLines(broken.size));

  for (const event of events) {
    output.push(...problemLines(event, runtime, options));
  }

  output.push(...variableProblemLines(events));

  output.push("");

  return output;
}

/** The settings files a `kept-values` event names, one per line under its sentence. */
export const keptValueFiles = (
  event: { files: readonly string[] },
  runtime: RuntimeContext,
) => event.files.map((file) => dim(`    ${displayPath(file, runtime)}`));

/** Events that mean the installation isn't fully working yet. */
const problemTypes = new Set<SyncEvent["type"]>([
  "notice",
  "not-installed",
  "lost-access",
  "lost-set",
  "foreign",
  "unset-variable",
  "unassigned-value",
]);

/** What a sync event asks the developer to look at, after the summary; nothing for the rest. */
function problemLines(
  event: SyncEvent,
  runtime: RuntimeContext,
  options: { preview?: boolean },
): string[] {
  if (event.type === "notice") {
    return ["", `${warn("!")} ${event.message}`];
  }

  if (isUnavailable(event)) {
    return unavailableLines(event, options);
  }

  if (event.type === "kept-values") {
    return [
      "",
      `${warn("!")} ${keptValuesMessage(event)}`,
      ...keptValueFiles(event, runtime),
    ];
  }

  if (event.type === "foreign") {
    const kind = assetKinds[event.kind];
    const fixes = foreignFixes(event);

    return [
      "",
      `${warn("!")} ${kind.one} ${bold(event.name)} from ${event.origin} was skipped: you already have one with that name in ${event.places.map((place) => displayPath(place.location, runtime)).join(", ")}. ${staysMessage(event)}`.trimEnd(),
      ...(fixes.rename
        ? [
            `  ${hint(fixes.rename, "Fix")}`,
            `  ${dim("or, to let BarnDog manage yours:")} ${bold(fixes.adopt)}`,
          ]
        : [
            `  ${hint(fixes.adopt, "Fix")}${dim("  to let BarnDog manage yours")}`,
          ]),
    ];
  }

  if (event.type === "clash") {
    return [
      "",
      `${warn("!")} ${assetKinds[event.kind].one} ${bold(event.skipped.name)} from ${event.skipped.origin} was skipped: ${inSentence(event.installed.origin)} already installs one with that name.`,
      `  ${hint(`barndog ${assetKinds[event.kind].command} rename ${event.skipped.name} --origin ${event.skipped.origin} --as ${event.skipped.rename}`, "Fix")}`,
    ];
  }

  return [];
}

/** A failure as people read it: what happened, how to fix it, and the command that does. */
type ErrorDescription = {
  message: string;
  fix?: string;
  command?: string;
  /** What `fix` does, when it is a choice rather than the fix. */
  choice?: string;
};

export function describeError(error: unknown): ErrorDescription {
  if (error instanceof LoginRequiredError) {
    return { message: error.message, fix: error.fix };
  }

  if (error instanceof SetupRequiredError) {
    return {
      message: "BarnDog isn't set up on this machine yet.",
      fix: "barndog init",
    };
  }

  if (error instanceof CliError) {
    return {
      message: error.message,
      fix: error.hint,
      command: error.command,
      choice: error.choice,
    };
  }

  if (
    error instanceof ApiError &&
    error.status === HTTP_STATUS.internalServerError
  ) {
    return {
      message: `The BarnDog server had a problem and couldn't finish this (${error.status}). If you run it yourself, check that it and its database are up.`,
    };
  }

  return { message: friendlyMessage(error), fix: friendlyHint(error) };
}

/**
 * Formats an error and optional repair command using stderr color support; does
 * not write to the stream.
 */
export function renderError(error: unknown): string {
  const stream = process.stderr;
  const { message, fix, command, choice } = describeError(error);
  if (choice && fix) {
    return [
      `${danger("✖", stream)} ${message}`,
      "",
      `  ${styleText("dim", `${choice}:`, { stream })}`,
      `  ${styleText("bold", fix, { stream })}`,
    ].join("\n");
  }

  const line = (label: string, text: string, style: "bold" | "reset") =>
    `\n  ${styleText("dim", label, { stream })} ${styleText(style, text, { stream })}`;

  // A fix in words reads as plain text; a fix that is itself a command is bold.
  return [
    `${danger("✖", stream)} ${message}`,
    fix ? line("Fix:", fix, command ? "reset" : "bold") : "",
    command ? line("Command:", command, "bold") : "",
  ].join("");
}

/** The same failure for `--json` callers, who parse rather than read. */
export function renderJsonError(error: unknown): string {
  const { message, fix, command } = describeError(error);

  return json({
    error: {
      message,
      ...(fix ? { fix } : {}),
      ...(command ? { command } : {}),
      ...(error instanceof ApiError ? { status: error.status } : {}),
      ...(error instanceof DecisionRequiredError
        ? { decisions: error.decisions }
        : {}),
    },
  });
}
