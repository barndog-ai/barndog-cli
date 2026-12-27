import type { Link } from "../../config/state.js";
import { adapters } from "../../harnesses/registry.js";
import type { Harness } from "../../harnesses/types.js";
import { assetKinds } from "../asset-kinds/index.js";
import type { HookSkip } from "../native/requirements.js";
import type { NamedKind } from "./names.js";

/**
 * Kept MCP values sync wrote into, or took out of, the settings `files`.
 * Each file holds the same `variables`; see kept-value-events.ts.
 */
export type KeptValuesEvent = {
  type: "kept-values";
  action: "wrote" | "removed";
  server: string;
  variables: string[];
  files: string[];
};

/** One coding tool's own Skill folder or MCP entry, where BarnDog wanted to install. */
export type ForeignPlace = {
  harness: Harness;
  /** The Skill folder, or the settings file holding the MCP entry. */
  location: string;
};

/**
 * BarnDog's copy was left out of this run because a coding tool already has
 * one of the developer's own under `name`, at each of `places`. `keptIn` are
 * the tools where BarnDog's copy was already installed, which keep it. `keys`
 * name the developer's for `barndog adopt --only`; `rename` is a name BarnDog's
 * could take instead, when one is free.
 */
export type ForeignEvent = {
  type: "foreign";
  kind: NamedKind;
  name: string;
  origin: string;
  places: ForeignPlace[];
  keptIn: Harness[];
  keys: string[];
  rename?: string;
};

/** One thing a sync did or noticed, reported to the user in order. */
export type SyncEvent =
  | {
      type: "native";
      action: "installed" | "updated" | "removed" | "unchanged";
      kind: "mcp" | "hook" | "knowledge" | "sync";
      harness: Harness;
      name: string;
    }
  /**
   * A Hook BarnDog doesn't install in one tool. `reason` says `cause` in words
   * for `--json` readers.
   */
  | {
      type: "unsupported";
      kind: "hook";
      harness: Harness;
      name: string;
      cause: HookSkip;
      reason: string;
    }
  | { type: "disabled"; id: string }
  /**
   * A variable an installed MCP server refers to that has no value here: not
   * kept by BarnDog, not in this environment. `from` is the variable it was
   * told to read instead (`mcp env set --from`).
   */
  | { type: "unset-variable"; server: string; variable: string; from?: string }
  /** A value a version 1 `secrets.json` kept that no MCP server has yet. */
  | { type: "unassigned-value"; variable: string }
  | { type: "notice"; message: string }
  | KeptValuesEvent
  | {
      type: "invalid";
      kind: "skill" | "mcp" | "hook";
      name: string;
      reason: string;
    }
  | {
      type: "clash";
      kind: NamedKind;
      name: string;
      installed: { name: string; origin: string };
      skipped: { name: string; origin: string; rename: string };
    }
  | ForeignEvent
  | { type: "installed" | "updated" | "removed" | "unchanged"; link: Link };

/** What an `unset-variable` event means, as one sentence. */
export function unsetValueMessage(event: {
  server: string;
  variable: string;
  from?: string;
}): string {
  return event.from
    ? `${event.from} has no value here, so ${event.server} can't read ${event.variable} from it.`
    : `${event.variable} has no value here, so ${event.server} can't use it.`;
}

/** What a `kept-values` event means, naming no file; its files are listed after it. */
export function keptValuesMessage(event: KeptValuesEvent): string {
  const { action, server, variables } = event;
  const listed = `${variables.length === 1 ? "value of" : "values of"} ${variables.join(", ")}`;

  if (action === "removed") {
    return `Removed the kept ${listed} for ${server}.`;
  }

  const stay = variables.length === 1 ? "It stays" : "They stay";

  return `Wrote the kept ${listed} for ${server}. ${stay} on this machine.`;
}

/** What an `unassigned-value` event means, as one sentence. */
export const unassignedValueMessage = (variable: string) =>
  `BarnDog keeps a value for ${variable} from before each value belonged to one MCP server, and no server has it yet.`;

/** Where a `foreign` event's asset goes on working, as a sentence; empty when nowhere. */
export const staysMessage = ({ keptIn }: ForeignEvent) =>
  keptIn.length
    ? `It stays in ${keptIn.map((harness) => adapters[harness].name).join(", ")}.`
    : "";

/** The commands that settle a `foreign` event. */
export type ForeignFixes = {
  /** Installs BarnDog's copy under a free name; undefined when none is free. */
  rename?: string;
  /** Lets BarnDog take over the developer's own. */
  adopt: string;
};

export function foreignFixes(event: ForeignEvent): ForeignFixes {
  const { command } = assetKinds[event.kind];

  return {
    rename: event.rename
      ? `barndog ${command} rename ${event.name} --origin ${event.origin} --as ${event.rename}`
      : undefined,
    adopt: `barndog adopt --only ${event.keys.join(" ")}`,
  };
}
