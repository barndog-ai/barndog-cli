/**
 * Finishes `barndog local move` once the shared copy exists. An unchanged local
 * copy is deleted and the shared one takes its place; one edited since the move
 * stays as a separate local asset. Either way the move record goes away, so no
 * asset stays half-moved.
 */
import type { RuntimeContext } from "../../runtime.js";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { SelectionState } from "../../config/selection.js";
import { resolveAssets } from "../asset-selection/index.js";
import {
  updateKeptValues,
  withMovedServers,
  type ServerMove,
} from "./kept-values.js";
import type { AssetCatalog, AssetReference } from "../asset-selection/types.js";
import { suppliedBy } from "../knowledge/index.js";
import { forgetImport } from "../imports/local.js";
import { saveSettings, type Settings } from "../../config/settings.js";
import { withSelection } from "../../config/environment.js";
import {
  localOverlay,
  moveDestination,
  readMoved,
  recordMoved,
  type MovedAsset,
} from "../workspace/overlay.js";
import {
  openRepoSource,
  openWorkspaceSource,
} from "../workspace/workspace-source.js";
import type { RepoSource } from "../workspace/repo-source.js";
import type { WorkspaceSource } from "../workspace/source.js";
import { treeFingerprint } from "../workspace/tree.js";
import type {
  RepoAsset,
  RepoKnowledge,
  WorkspaceModel,
} from "../workspace/format.js";

/** What finishing the moves changed. */
type SettledMoves = {
  selection: SelectionState;
  /** Shared copies of moved documents that nothing else puts on the developer's list. */
  installKnowledge: string[];
  /** A sentence for each move that finished or is still waiting. */
  notices: string[];
  /** Whether a local folder or file was deleted, so the catalog must be read again. */
  removedLocal: boolean;
};

type SettleInput = {
  overlay: RepoSource;
  /** Reads the shared workspace too; used to compare a move recorded without its version. */
  source: WorkspaceSource;
  catalog: AssetCatalog;
  selection: SelectionState;
  settings: Settings;
  /** The shared workspace's knowledge documents; null when they can't be listed here. */
  sharedKnowledge: () => Promise<readonly RepoKnowledge[] | null>;
  /** False for a dry run: nothing is deleted or recorded. */
  persist: boolean;
  /** Saves the selection with the shared copies in it, before any local copy is deleted. */
  saveSelection: (
    selection: SelectionState,
    installKnowledge: readonly string[],
  ) => Promise<void>;
  runtime: RuntimeContext;
};

const targetOf = (entry: MovedAsset) => entry.target ?? "the shared workspace";

const waiting = (entry: MovedAsset) =>
  `${entry.name} is still moving to ${moveDestination(entry)}. Your local copy stays in use until that merges.`;

/** Whether the local copy still holds exactly what was moved. */
async function unchanged(
  entry: MovedAsset,
  local: RepoAsset,
  shared: AssetReference,
  input: SettleInput,
) {
  if (entry.version) {
    return local.publishedVersion === entry.version;
  }

  // Moves recorded before versions were kept: compare with the shared copy.
  if (local.kind === "mcp") {
    return isDeepStrictEqual(
      await input.source.mcpDefinition(shared),
      local.definition,
    );
  }

  const folder = await input.source.packageFolder(local.kind, shared);

  return (
    (await treeFingerprint(folder, input.runtime)) ===
    (await treeFingerprint(
      join(input.overlay.label, local.path),
      input.runtime,
    ))
  );
}

/** Where a knowledge move stands; Cloud knowledge is published at once, so only Git waits. */
async function knowledgeOutcome(
  entry: MovedAsset,
  model: WorkspaceModel,
  input: SettleInput,
): Promise<{
  state: "waiting" | "gone" | "changed" | "unchanged";
  /** The shared copy, once it exists. */
  shared?: RepoKnowledge;
}> {
  const doc = model.knowledge.find((d) => d.path === entry.path);
  if (!doc) {
    return { state: "gone" };
  }

  // Recorded before versions were kept, and Cloud knowledge can't be compared here.
  if (!entry.version) {
    return { state: "changed" };
  }

  const shared = (await input.sharedKnowledge())?.find(
    ({ content, owner }) =>
      content.name === entry.name &&
      // Moves recorded before 0.3.0 have no owner; names were unique then.
      (!entry.ownerId || owner.id === entry.ownerId),
  );

  if (!shared) {
    return { state: "waiting" };
  }

  return {
    state: doc.version === entry.version ? "unchanged" : "changed",
    shared,
  };
}

/** The ID of a moved document's shared copy, unless something else lists it already. */
function needsInstalling(
  shared: RepoKnowledge | undefined,
  settings: Settings,
): string[] {
  const listed =
    !shared ||
    suppliedBy({ owner: shared.owner, followers: [] }, settings, {
      organizationId: shared.owner.id,
    }).length > 0;

  return listed ? [] : [shared.id];
}

/** Only paths the local workspace's own model lists get here, so they stay inside it. */
async function removeLocal(entry: MovedAsset, input: SettleInput) {
  await rm(join(input.overlay.label, entry.path), {
    recursive: true,
    force: true,
  });

  await forgetImport(input.overlay.label, entry.kind, entry.name);
}

/** Kept MCP values follow each moved server to its shared copy. */
async function carryKeptValues(
  servers: readonly ServerMove[],
  runtime: RuntimeContext,
) {
  if (servers.length) {
    await updateKeptValues(
      (secrets) => withMovedServers(secrets, servers),
      runtime,
    );
  }
}

async function settleMoves(input: SettleInput): Promise<SettledMoves> {
  const records = await readMoved(input.overlay.label);
  if (!records.length) {
    return {
      selection: input.selection,
      installKnowledge: [],
      notices: [],
      removedLocal: false,
    };
  }

  const model = await input.overlay.model();
  const selected = new Set(
    resolveAssets(input.catalog, input.selection).assets.map(
      (entry) => entry.asset.id,
    ),
  );

  const ids = [...input.selection.individualAssetIds];
  const installKnowledge: string[] = [];
  const notices: string[] = [];
  const finished: string[] = [];

  const removals: MovedAsset[] = [];
  const servers: (ServerMove & { kind: MovedAsset["kind"] })[] = [];

  const finish = (entry: MovedAsset, keep: boolean) => {
    finished.push(entry.path);
    if (keep) {
      notices.push(
        `${entry.name} changed after it was moved to ${targetOf(entry)}, so your local copy stays as a separate asset.`,
      );

      return;
    }

    removals.push(entry);
    notices.push(
      `${entry.name} moved to ${targetOf(entry)}. Removed the local copy at ${join(input.overlay.label, entry.path)}.`,
    );
  };

  for (const entry of records) {
    if (entry.kind === "knowledge") {
      const { state, shared } = await knowledgeOutcome(entry, model, input);
      if (state === "waiting") {
        notices.push(waiting(entry));
      } else if (state === "gone") {
        finished.push(entry.path);
      } else {
        finish(entry, state === "changed");
      }

      installKnowledge.push(...needsInstalling(shared, input.settings));

      continue;
    }

    const shared = input.catalog.assets.find(
      (asset) =>
        !asset.owner.localOnly &&
        asset.kind === entry.kind &&
        asset.name === entry.name &&
        asset.owner.id === entry.ownerId,
    );

    if (!shared) {
      notices.push(waiting(entry));
      continue;
    }

    if (!selected.has(shared.id) && !ids.includes(shared.id)) {
      ids.push(shared.id);
    }

    const local = model.assets.find((asset) => asset.path === entry.path);
    if (!local) {
      finished.push(entry.path);
      continue;
    }

    const keep = !(await unchanged(entry, local, shared, input));
    servers.push({
      kind: entry.kind,
      from: local.id,
      to: shared.id,
      copy: keep,
    });

    finish(entry, keep);
  }

  const selection =
    ids.length === input.selection.individualAssetIds.length
      ? input.selection
      : { ...input.selection, individualAssetIds: ids };

  if (input.persist && finished.length) {
    // Saved first, so an interrupted sync can't leave an asset with neither copy.
    await input.saveSelection(selection, installKnowledge);
    await carryKeptValues(
      servers.filter((server) => server.kind === "mcp"),
      input.runtime,
    );

    for (const entry of removals) {
      await removeLocal(entry, input);
    }

    await recordMoved(input.overlay.label, [], finished);
  }

  return {
    selection,
    installKnowledge,
    notices,
    removedLocal: input.persist && removals.length > 0,
  };
}

/**
 * A machine that stopped using a Git or Cloud workspace can't finish moves
 * into it, so they end here and the local copies stay as they are.
 */
async function dropUnreachable(settings: Settings, persist: boolean) {
  const folder = settings.localWorkspace?.path;
  const records = folder ? await readMoved(folder) : [];
  if (!folder || !records.length || !persist) {
    return [];
  }

  await recordMoved(
    folder,
    [],
    records.map((entry) => entry.path),
  );

  return [
    `This machine no longer uses the workspace ${records.map((entry) => entry.name).join(", ")} ${records.length === 1 ? "was" : "were"} moving to, so ${records.length === 1 ? "its local copy stays" : "their local copies stay"} as ${records.length === 1 ? "it is" : "they are"}.`,
  ];
}

/** What sync works from after finishing the moves it can. */
type FinishedMoves = {
  settings: Settings;
  source: WorkspaceSource | undefined;
  catalog: AssetCatalog;
  selection: SelectionState;
  notices: string[];
};

/** Settings with documents added to the developer's own list. */
function withInstalledKnowledge(
  settings: Settings,
  ids: readonly string[],
): Settings {
  const choices = settings.knowledgeDocuments ?? { installed: [], removed: [] };

  return ids.length
    ? {
        ...settings,
        knowledgeDocuments: {
          ...choices,
          installed: [...new Set([...choices.installed, ...ids])],
        },
      }
    : settings;
}

/**
 * Finishes the moves whose shared copy exists. When a local copy was deleted,
 * the catalog read before it still lists that copy, so it is read again
 * unless the caller supplied it (`reread` false).
 */
export async function finishMoves(input: {
  settings: Settings;
  source: WorkspaceSource | undefined;
  catalog: AssetCatalog;
  selection: SelectionState;
  /** Sync's own options: a dry run changes nothing, and a supplied catalog isn't read again. */
  options: {
    dryRun?: boolean;
    source?: WorkspaceSource;
    catalog?: AssetCatalog;
  };
  configPath: string | undefined;
  runtime: RuntimeContext;
}): Promise<FinishedMoves> {
  const { settings, source, options, runtime } = input;
  // A one-off --config delivery never changes what this machine keeps.
  const persist = !options.dryRun && !input.configPath;
  const reread = !options.source && !options.catalog;
  const overlay = localOverlay(settings, runtime);
  if (!overlay || !source) {
    return {
      settings,
      source,
      catalog: input.catalog,
      selection: input.selection,
      notices: await dropUnreachable(settings, persist),
    };
  }

  const { installKnowledge, removedLocal, ...moves } = await settleMoves({
    settings,
    overlay,
    source,
    catalog: input.catalog,
    selection: input.selection,
    sharedKnowledge: async () =>
      settings.gitWorkspace
        ? ((
            await openRepoSource(settings, runtime, {
              refresh: "none",
            })?.model()
          )?.knowledge ?? null)
        : null,
    persist,
    saveSelection: (next, ids) =>
      saveSettings(
        withSelection(withInstalledKnowledge(settings, ids), next),
        runtime.home,
      ),
    runtime,
  });

  const settled = {
    ...moves,
    settings: withInstalledKnowledge(settings, installKnowledge),
  };

  if (!removedLocal || !reread) {
    return { source, catalog: input.catalog, ...settled };
  }

  const fresh =
    openWorkspaceSource(settings, runtime, { refresh: "none" }) ?? source;

  return { source: fresh, catalog: await fresh.catalog(), ...settled };
}
