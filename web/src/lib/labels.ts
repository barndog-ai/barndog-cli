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
    addHint: "a folder or Git repo with hook.yaml",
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
  unavailable: {
    label: "Unavailable",
    tone: "warning",
    help: "Your workspace no longer has it, and every sync stops until you remove it.",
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
  invalid: {
    label: "Invalid files",
    tone: "warning",
    help: "Every sync skips it until its files are fixed.",
  },
  clash: {
    label: "Name clash",
    tone: "warning",
    help: "Something else already uses this name. Choose which to keep.",
  },
  modified: {
    label: "Edited by hand",
    tone: "danger",
    help: "The installed files were changed outside BarnDog, and every sync stops until that's undone. Doctor says how.",
  },
  removing: {
    label: "Pending removal",
    tone: "muted",
    help: "No longer selected. The next sync removes it.",
  },
};

/** The filter tabs of a list: what is on this machine, what isn't, and what's wrong. */
export type AssetGroup =
  "installed" | "pending" | "disabled" | "available" | "attention";

/**
 * Which tab an asset is in besides Needs attention. None, when no coding tool
 * has it and a sync won't change that, as for a Hook that can't run.
 */
export function assetGroup({
  state,
  harnesses,
}: WebAsset): Exclude<AssetGroup, "attention"> | null {
  if (state === "pending" || state === "disabled" || state === "available") {
    return state;
  }

  return harnesses.length ? "installed" : null;
}

const troubled: ReadonlySet<AssetState> = new Set([
  "clash",
  "modified",
  "cant-run",
  "invalid",
  "unavailable",
]);

/** Whether an MCP server reads a variable that has no value here. */
export const lacksValue = ({ unsetVariables }: WebAsset) =>
  Boolean(unsetVariables?.length);

/** Whether there's something to fix about an asset, in its state or its variables. */
export const needsAttention = (asset: WebAsset) =>
  troubled.has(asset.state) || lacksValue(asset);

export const harnessShort: Record<Harness, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
};

const conjunction = new Intl.ListFormat("en", { type: "conjunction" });

/** "Claude Code, Codex, and Cursor", each named once. */
export const toolNames = (harnesses: readonly Harness[]) =>
  conjunction.format([...new Set(harnesses)].map((id) => harnessShort[id]));

/** Natural order, so `helper-9` comes before `helper-10`. */
export const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
}).compare;

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** What a message calls some assets: one by its name, several by their number. */
export const countOrName = (
  names: readonly string[],
  words: { one: string; many: string },
) =>
  names.length === 1 && names[0]
    ? names[0]
    : plural(names.length, words.one, words.many);

/** A path inside the home folder, as the CLI prints it; any other stays as it is. */
export function tildePath(path: string, home: string) {
  const rest = path.slice(home.length);
  // Nothing, "/" or "\" follows it, so /home/ann doesn't match /home/anna.
  const inside =
    path.startsWith(home) && ["", "/", "\\"].includes(rest.charAt(0));

  return inside ? `~${rest}` : path;
}

export const scopeTypes: Record<string, string> = {
  org: "Organization",
  team: "Team",
  repo: "Repository",
  dev: "Personal",
  local: "Local folder",
};
