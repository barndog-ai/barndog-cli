import { z } from "zod";

import { packageKindList } from "../../config/selection.js";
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

export const namedAssetSchema = z.object({
  id: z.string(),
  kind: z.enum([...packageKindList, "mcp"]),
  name: z.string(),
});

/** An asset installed on this machine that the workspace no longer offers. */
export type NamedAsset = z.infer<typeof namedAssetSchema>;

/**
 * Something selected that the workspace no longer offers. Background syncs
 * save these in `notices.json`, so the shape is part of the public surface.
 */
export const unavailableEventSchema = z.discriminatedUnion("type", [
  /** Deleted from the workspace: sync takes it off this machine. */
  z.object({ type: z.literal("deleted"), asset: namedAssetSchema }),
  /** The developer lost access: the installed version stays, without updates. */
  z.object({ type: z.literal("lost-access"), asset: namedAssetSchema }),
  /** Selected, never installed here, and not offered any more; nothing knows its name. */
  z.object({
    type: z.literal("not-installed"),
    id: z.string(),
    /** Whether it was deleted, so it also left the selection. */
    deleted: z.boolean(),
  }),
  /**
   * A subscribed set the developer lost access to. `assets` stay installed;
   * with several such sets, each lists them all, since nothing records which
   * set installed what.
   */
  z.object({
    type: z.literal("lost-set"),
    scope: z.object({ type: z.enum(["org", "team", "repo"]), id: z.string() }),
    assets: z.array(namedAssetSchema),
  }),
]);

export type UnavailableEvent = z.infer<typeof unavailableEventSchema>;

const unavailableTypes: readonly string[] = [
  "deleted",
  "lost-access",
  "not-installed",
  "lost-set",
] satisfies UnavailableEvent["type"][];

export const isUnavailable = (event: SyncEvent): event is UnavailableEvent =>
  unavailableTypes.includes(event.type);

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
  | UnavailableEvent
  | KeptValuesEvent
  | {
      type: "invalid";
      id: string;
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

/** What an unavailable asset or set means, as sentences; `preview` before a sync has acted on it. */
export function unavailableMessage(
  event: UnavailableEvent,
  { preview = false } = {},
): string {
  switch (event.type) {
    case "deleted":
      return `${event.asset.name} was deleted from your workspace${preview ? ". The next sync removes it from this machine" : " and removed from this machine"}.`;
    case "lost-access":
      return `${event.asset.name} is no longer shared with you. You keep the version you have, without updates.`;
    case "not-installed":
      return event.deleted
        ? "An asset you selected was deleted from your workspace, so it's no longer selected."
        : `An asset you selected (${event.id}) isn't shared with you any more, so it wasn't installed.`;
    case "lost-set": {
      const count = event.assets.length;
      if (!count) {
        return "A set you subscribe to isn't available to you any more.";
      }

      return `A set you subscribe to isn't available to you any more. What it installed stays, without updates: ${event.assets.map((asset) => asset.name).join(", ")}.`;
    }
  }
}

/** One way to settle something unavailable, and the command that does it. */
export type Choice = { label: string; command: string };

/** The ways to settle an unavailable asset or set; none when sync already did. */
export function unavailableChoices(event: UnavailableEvent): Choice[] {
  switch (event.type) {
    case "deleted":
      return [];
    case "lost-access": {
      const command = `barndog ${assetKinds[event.asset.kind].command}`;

      return [
        {
          label: "Keep it as your own",
          command: `${command} keep ${event.asset.name}`,
        },
        {
          label: "Remove it",
          command: `${command} remove ${event.asset.name}`,
        },
      ];
    }

    case "not-installed":
      return event.deleted
        ? []
        : [
            {
              label: "Take it off your list",
              // Its kind is unknown, and any group removes an asset by its ID.
              command: `barndog skills remove ${event.id}`,
            },
          ];
    case "lost-set": {
      const scope = `${event.scope.type}/${event.scope.id}`;

      return [
        ...(event.assets.length
          ? [
              {
                label: "Keep its assets as your own",
                command: `barndog sets keep ${scope}`,
              },
            ]
          : []),
        { label: "Unsubscribe", command: `barndog sets remove ${scope}` },
      ];
    }
  }
}
