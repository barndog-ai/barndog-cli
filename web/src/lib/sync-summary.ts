/**
 * What a sync did, in a sentence, and what it left for the person to do. It
 * follows the CLI's sync output: BarnDog's own registrations (session-start
 * sync, knowledge index) aren't counted or listed, and nothing is called up to
 * date while something was skipped.
 */
import {
  keptValuesMessage,
  unassignedValueMessage,
  unsetValueMessage,
} from "../../../src/features/environment/events";
import {
  byName,
  harnessShort,
  kinds,
  plural,
  toolNames,
  type AssetKind,
  type Harness,
  type SyncEvent,
  type WebAsset,
} from "./labels";

/** Two assets of BarnDog's want one name. */
export type ClashEvent = Extract<SyncEvent, { type: "clash" }>;

/** A coding tool already has something under a name BarnDog wants. */
export type ToolClashEvent = Extract<SyncEvent, { type: "foreign" }>;

export type AnyClash = ClashEvent | ToolClashEvent;

const clashesIn = (events: readonly SyncEvent[]): AnyClash[] =>
  events.flatMap((e) =>
    e.type === "clash" || e.type === "foreign" ? [e] : [],
  );

/** The clash that kept an asset out of a sync. */
export const clashOf = (
  { kind, name, installedName, origin }: WebAsset,
  events: readonly SyncEvent[],
) =>
  clashesIn(events).find((e) =>
    e.type === "clash"
      ? e.kind === kind &&
        e.skipped.name === name &&
        e.skipped.origin === origin
      : e.kind === kind && e.name === installedName && e.origin === origin,
  );

/** Something a sync left undone, as a short phrase: "1 name clash skipped". */
type Problem = { about: "clash" | "invalid" | "hook" | "value"; text: string };

export type SyncSummary = {
  /** What changed: "Installed 3, removed 1." */
  headline: string;
  /** Whether anything did. */
  changed: boolean;
  problems: Problem[];
  /** Sentences the sync had for the person, such as a repo it couldn't reach. */
  notices: string[];
  clashes: AnyClash[];
  /** Every change and problem, one entry each; some hold several lines. */
  rows: string[];
};

const verbs = {
  installed: "Installed",
  updated: "Updated",
  removed: "Removed",
} as const;

type Action = keyof typeof verbs;

/** One asset that changed in one coding tool. */
type Change = { action: Action; kind: AssetKind; name: string; tool: Harness };

function changeOf(event: SyncEvent): Change | null {
  if (event.type === "native") {
    const { action, kind, name, harness } = event;

    return action === "unchanged" || kind === "knowledge" || kind === "sync"
      ? null
      : { action, kind, name, tool: harness };
  }

  if (
    event.type === "installed" ||
    event.type === "updated" ||
    event.type === "removed"
  ) {
    const { target, harness } = event.link;

    return {
      action: event.type,
      kind: "skill",
      // A Skill's link is a folder named for it; Windows paths use "\".
      name: target.split(/[\\/]/).at(-1) ?? target,
      tool: harness,
    };
  }

  return null;
}

/** Each asset once per action, with every tool it changed in, by name. */
function groupChanges(events: readonly SyncEvent[]) {
  const groups = new Map<string, Change & { tools: string[] }>();
  for (const event of events) {
    const change = changeOf(event);
    if (!change) {
      continue;
    }

    const key = `${change.action}/${change.kind}/${change.name}`;
    const group = groups.get(key) ?? { ...change, tools: [] };
    group.tools.push(harnessShort[change.tool]);
    groups.set(key, group);
  }

  return [...groups.values()].sort(
    (a, b) => a.action.localeCompare(b.action) || byName(a.name, b.name),
  );
}

/** The Hooks this machine lacks something for; one with no version for a tool is expected. */
const cantRun = (event: SyncEvent) =>
  event.type === "unsupported" && event.cause.type === "missing-requirement";

const toolClashText = ({ name, places }: ToolClashEvent) =>
  `${toolNames(places.map(({ harness }) => harness))} already ${places.length === 1 ? "has" : "have"} ${name}`;

/** The phrases for what a sync left undone, counted; nothing for a count of none. */
function problemsIn(events: readonly SyncEvent[]): Problem[] {
  const count = (type: SyncEvent["type"]) =>
    events.filter((event) => event.type === type).length;

  const clashes = clashesIn(events);
  const [clash] = clashes;

  const brokenHooks = new Set(
    events.flatMap((e) =>
      e.type === "unsupported" && cantRun(e) ? [e.name] : [],
    ),
  );

  const found: (Problem & { count: number })[] = [
    {
      about: "clash",
      count: clashes.length,
      text:
        clashes.length === 1 && clash?.type === "foreign"
          ? toolClashText(clash)
          : `${plural(clashes.length, "name clash", "name clashes")} skipped`,
    },
    {
      about: "invalid",
      count: count("invalid"),
      text: `${plural(count("invalid"), "invalid asset")} skipped`,
    },
    {
      about: "hook",
      count: brokenHooks.size,
      text: `${plural(brokenHooks.size, "Hook")} can't run here`,
    },
    {
      about: "value",
      count: count("unset-variable"),
      text: `${plural(count("unset-variable"), "variable")} without a value`,
    },
    {
      about: "value",
      count: count("unassigned-value"),
      text: `${plural(count("unassigned-value"), "kept value")} without a server`,
    },
  ];

  return found.flatMap(({ about, count, text }) =>
    count ? [{ about, text }] : [],
  );
}

/** What an event asks the person to look at, in the CLI's words; nothing for the rest. */
function problemRow(event: SyncEvent): string[] {
  switch (event.type) {
    case "clash":
      return [
        `${kinds[event.kind].one} ${event.skipped.name} from ${event.skipped.origin} was skipped: ${event.installed.origin} already installs one with that name.`,
      ];
    case "foreign": {
      const tools = event.places.map(({ harness }) => harnessShort[harness]);

      return [
        `${kinds[event.kind].one} ${event.name} from ${event.origin} wasn't installed in ${tools.join(", ")}, which already ${tools.length === 1 ? "has" : "have"} one with that name.`,
      ];
    }

    case "invalid":
      return [`${event.name} was skipped: ${event.reason}`];
    case "unsupported":
      // The reason ends a sentence that starts with the Hook's name.
      return cantRun(event) ? [`${event.name} ${event.reason}.`] : [];
    case "unset-variable":
      return [unsetValueMessage(event)];
    case "unassigned-value":
      return [unassignedValueMessage(event.variable)];
    case "kept-values":
      return [[keptValuesMessage(event), ...event.files].join("\n")];
    case "notice":
      return [event.message];
    default:
      return [];
  }
}

export function summarize(events: readonly SyncEvent[]): SyncSummary {
  const changes = groupChanges(events);
  const changed = (["installed", "updated", "removed"] as const).flatMap(
    (action) => {
      const count = changes.filter((c) => c.action === action).length;

      return count ? [`${action} ${count}`] : [];
    },
  );

  const problems = problemsIn(events);
  const notices = events.flatMap((e) =>
    e.type === "notice" ? [e.message] : [],
  );

  const quiet =
    problems.length || notices.length
      ? "Nothing changed."
      : "Everything is up to date.";

  const sentence = `${changed.join(", ")}.`;

  return {
    headline: changed.length
      ? `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`
      : quiet,
    changed: changed.length > 0,
    problems,
    notices,
    clashes: clashesIn(events),
    rows: [
      ...changes.map(
        (c) =>
          `${verbs[c.action]} ${kinds[c.kind].one} ${c.name} in ${c.tools.join(", ")}`,
      ),
      // A Hook that lacks a command says so once, not for every tool.
      ...new Set(events.flatMap(problemRow)),
    ],
  };
}
