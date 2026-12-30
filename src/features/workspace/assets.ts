import { localPath } from "../../platform.js";
import type { RuntimeContext } from "../../runtime.js";
import type { AssetKind } from "../../config/selection.js";
import { hookMetadata } from "@barndog-ai/api-contract/package";
import { CliError } from "../../errors.js";
import { matchesOwner } from "../server/owner.js";
import { ownerLabel } from "../server/owner.js";
import {
  type RepoAsset,
  type WorkspaceModel,
  loadWorkspace,
} from "./format.js";
import { folderSnapshot } from "./snapshot.js";
import type { Settings } from "../../config/settings.js";
import { openRepoSource } from "./workspace-source.js";
import { LOCAL_OWNER, localOverlay } from "./overlay.js";
import { assetNotFound } from "../asset-kinds/index.js";
import { only } from "../../shared/lookup.js";
import type { HookManifest, McpDefinition } from "@barndog-ai/api-contract";

/** The repo-backed source that answers for an owner, if any. */
export function repoForOwner(
  settings: Settings,
  runtime: RuntimeContext,
  owner: string,
) {
  const overlay = localOverlay(settings, runtime);

  return owner === LOCAL_OWNER && overlay
    ? overlay
    : openRepoSource(settings, runtime, { refresh: "auto" });
}

/** Finds one asset by name and owner, the way cloud commands address assets. */
export function selectRepoAsset(
  model: WorkspaceModel,
  kind: AssetKind,
  name: string,
  owner: string,
): RepoAsset {
  const matches = model.assets.filter(
    (asset) =>
      asset.kind === kind &&
      (asset.id === name || asset.name === name) &&
      (owner === LOCAL_OWNER || matchesOwner(asset.owner, owner, model)),
  );

  const asset = only(matches);
  if (!asset) {
    throw assetNotFound(kind, name, owner);
  }

  if (asset.invalid) {
    throw new CliError(`${asset.path} is invalid: ${asset.invalid}`);
  }

  return asset;
}

/** A Git or local workspace asset as `show` prints it. */
export type RepoAssetView = {
  id: string;
  kind: AssetKind;
  name: string;
  /** The owner selector, such as `team/<slug>`. */
  owner: string;
  path: string;
  version: string;
  description: string;
  definition?: McpDefinition;
  manifest?: HookManifest;
};

export function showRepoAsset(asset: RepoAsset): RepoAssetView {
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    owner: ownerLabel(asset.owner),
    path: asset.path,
    version: asset.publishedVersion,
    description: asset.description,
    ...(asset.definition ? { definition: asset.definition } : {}),
    ...(asset.kind === "hook" ? { manifest: hookMetadata(asset.entries) } : {}),
  };
}

/** What a valid workspace folder holds. */
export type FolderSummary = {
  workspace: string;
  assets: number;
  knowledge: number;
};

/** Checks a workspace folder without installing anything, for use in repo CI. */
export async function validateFolder(
  directory: string,
  runtime: RuntimeContext,
): Promise<FolderSummary> {
  const model = await loadWorkspace(
    await folderSnapshot(localPath(directory, runtime), runtime),
  );

  if (model.problems.length) {
    throw new CliError(
      `${model.problems.length} problem${model.problems.length === 1 ? "" : "s"} found:\n${model.problems.map((problem) => `  ${problem.path}: ${problem.reason}`).join("\n")}`,
      "Fix the files listed, then validate again",
    );
  }

  return {
    workspace: model.config.name,
    assets: model.assets.length,
    knowledge: model.knowledge.length,
  };
}
