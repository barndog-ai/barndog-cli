/** The words and tones the page uses for kinds, states and tools, matching the CLI's. */
import type { Output } from "./api";

export type AppState = Output<"state">;

export type WebAsset = AppState["assets"][number];

export type AssetKind = WebAsset["kind"];

export type AssetState = WebAsset["state"];

export type Harness = AppState["harnesses"][number]["id"];

export type SyncEvent = Output<"sync">["events"][number];

export const kinds = {
  skill: {
    one: "Skill",
    many: "Skills",
    path: "/skills",
    command: "skills",
    addHint: "a folder or Git repo with SKILL.md",
  },
  mcp: {
    one: "MCP server",
    many: "MCP servers",
    path: "/mcp",
    command: "mcp",
    addHint: "pasted JSON from a coding tool's settings",
  },
  hook: {
    one: "Hook",
    many: "Hooks",
    path: "/hooks",
    command: "hooks",
    addHint: "a Git repo with hook.yaml",
  },
} satisfies Record<AssetKind, unknown>;

export const kindList: AssetKind[] = ["skill", "mcp", "hook"];

/** How much a state needs attention; drives the badge colour. */
export type Tone =
  "success" | "neutral" | "warning" | "danger" | "info" | "muted";

export const states: Record<
  AssetState,
  { label: string; tone: Tone; help: string }
> = {
  installed: {
    label: "Installed",
    tone: "success",
    help: "Installed in your coding tools.",
  },
  available: {
    label: "Available",
    tone: "muted",
    help: "Published in your workspace. Install it to use it.",
  },
  disabled: {
    label: "Disabled",
    tone: "neutral",
    help: "Still selected, but taken out of your coding tools until you enable it.",
  },
  pending: {
    label: "Pending",
    tone: "info",
    help: "Selected, and installed at the next sync.",
  },
  outdated: {
    label: "Update available",
    tone: "info",
    help: "A newer version is published. Sync to install it.",
  },
  "cant-run": {
    label: "Can't run",
    tone: "warning",
    help: "This machine lacks what its scripts need. Doctor lists what's missing.",
  },
  "no-version": {
    label: "No version for your tools",
    tone: "muted",
    help: "It has no implementation for any coding tool you use.",
  },
  clash: {
    label: "Name clash",
    tone: "warning",
    help: "Another asset already uses this name. Rename one of them.",
  },
  modified: {
    label: "Edited by hand",
    tone: "danger",
    help: "The installed files were changed outside BarnDog, so sync leaves them alone.",
  },
  removing: {
    label: "Pending removal",
    tone: "muted",
    help: "No longer selected. The next sync removes it.",
  },
};

/** Which filter tab a state belongs to. */
export type StateGroup = "installed" | "disabled" | "available" | "attention";

export function stateGroup(
  state: AssetState,
): Exclude<StateGroup, "attention"> {
  if (state === "available" || state === "disabled") {
    return state;
  }

  return "installed";
}

export const needsAttention = (state: AssetState) =>
  state === "clash" || state === "modified" || state === "cant-run";

export const harnessShort: Record<Harness, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
};

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** A home-relative path, as the CLI prints them. */
export function tildePath(path: string, home: string) {
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/** A scope's origin selector, as `barndog sets` names it: `org`, `team/web`, `local`. */
export function originLabel(scope: {
  type: string;
  slug?: string | null;
  id: string;
}) {
  if (scope.type === "local") {
    return "local";
  }

  return scope.type === "org"
    ? "org"
    : `${scope.type}/${scope.slug ?? scope.id}`;
}

export const scopeTypes: Record<string, string> = {
  org: "Organization",
  team: "Team",
  repo: "Repository",
  dev: "Personal",
  local: "Local folder",
};
