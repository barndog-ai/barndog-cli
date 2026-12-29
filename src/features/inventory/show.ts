import { hookSchema, skillSchema } from "@barndog-ai/api-contract";
import type { RuntimeContext } from "../../runtime.js";
import { readSettings } from "../../config/settings.js";
import type { PackageKind } from "../../config/selection.js";
import type { HookHarness } from "../../harnesses/types.js";
import { hookHarnesses } from "../../harnesses/registry.js";
import { selectAsset } from "../server/catalog.js";
import { ownerLabel } from "../server/owner.js";
import {
  repoForOwner,
  selectRepoAsset,
  showRepoAsset,
} from "../workspace/assets.js";
import type { RepoAsset } from "../workspace/format.js";
import { inventory, type InventoryItem } from "./index.js";
import {
  cloudHookCompatibility,
  repoHookCompatibility,
} from "../hooks/compatibility.js";
import type { HarnessCompatibility } from "../hooks/types.js";

/** A Skill or Hook as `skills show` and `hooks show` describe it. */
export type PackageDetails = {
  id: string;
  kind: PackageKind;
  name: string;
  /** The owner selector, such as `team/<slug>` or `local`. */
  owner: string;
  /** A release number in a Cloud Workspace; a content hash in a local or Git one. */
  version: number | string;
  description: string;
  /** Hooks only: the events each coding tool runs it on, for the tools it implements. */
  events?: Partial<Record<HookHarness, string[]>>;
  /** Hooks only: support, requirements and the author's notes in each tool BarnDog manages. */
  compatibility?: HarnessCompatibility[];
  /** Null when this machine hasn't selected it. */
  installed: Pick<InventoryItem, "state" | "harnesses" | "paths"> | null;
};

type Described = Omit<PackageDetails, "installed">;

/** What a Skill or Hook is, where it comes from, and where this machine has it. */
export async function showPackage(
  kind: PackageKind,
  name: string,
  owner: string,
  runtime: RuntimeContext,
): Promise<PackageDetails> {
  const { home } = runtime;

  const settings = await readSettings(home);
  const repo = settings && repoForOwner(settings, runtime, owner);
  const described = repo
    ? await repoDetails(
        selectRepoAsset(await repo.model(), kind, name, owner),
        kind,
        runtime,
      )
    : await cloudDetails(kind, name, owner, runtime);

  const item = (await inventory(runtime)).items.find(
    (entry) => entry.id === described.id,
  );

  return {
    ...described,
    installed: item
      ? { state: item.state, harnesses: item.harnesses, paths: item.paths }
      : null,
  };
}

async function repoDetails(
  asset: RepoAsset,
  kind: PackageKind,
  runtime: RuntimeContext,
): Promise<Described> {
  const view = showRepoAsset(asset);
  const events = view.manifest
    ? eventsByTool((harness) => view.manifest?.implementations[harness]?.events)
    : undefined;

  return {
    id: view.id,
    kind,
    name: view.name,
    owner: view.owner,
    version: view.version,
    description: view.description,
    ...(events ? { events } : {}),
    ...(kind === "hook"
      ? {
          compatibility: (await repoHookCompatibility(asset, runtime))
            .compatibility,
        }
      : {}),
  };
}

async function cloudDetails(
  kind: PackageKind,
  name: string,
  owner: string,
  runtime: RuntimeContext,
): Promise<Described> {
  const { asset } = await selectAsset(kind, name, owner, runtime);
  if (kind === "skill") {
    const skill = skillSchema.parse(asset);

    return {
      id: skill.id,
      kind,
      name: skill.name,
      owner: ownerLabel(skill.owner),
      version: skill.version.number,
      description: skill.version.description,
    };
  }

  const hook = hookSchema.parse(asset);

  return {
    id: hook.id,
    kind,
    name: hook.name,
    owner: ownerLabel(hook.owner),
    version: hook.version.number,
    description: hook.version.description,
    events: eventsByTool(
      (harness) =>
        hook.compatibility.find((row) => row.harness === harness)
          ?.implementation?.events,
    ),
    compatibility: (await cloudHookCompatibility(hook, runtime)).compatibility,
  };
}

/** Event names per tool, leaving out tools the Hook has no implementation for. */
function eventsByTool(
  eventsOf: (harness: HookHarness) => object | undefined,
): Partial<Record<HookHarness, string[]>> {
  const result: Partial<Record<HookHarness, string[]>> = {};
  for (const harness of hookHarnesses) {
    const events = eventsOf(harness);
    if (events) {
      result[harness] = Object.keys(events);
    }
  }

  return result;
}
