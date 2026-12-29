/**
 * `skills keep`, `hooks keep`, `mcp keep` and `sets keep`: turns assets that
 * are no longer shared with the developer into their own local ones. The
 * installed version, with any edits made to it by hand, becomes the local copy.
 * Sync never replaces it, even if access returns.
 */
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

import { mcpDefinitionSchema } from "@barndog-ai/api-contract";
import type { PackageEntry } from "@barndog-ai/api-contract/package";
import { stringify } from "yaml";

import { selectionState, withSelection } from "../../config/environment.js";
import {
  readSettings,
  saveSettings,
  SetupRequiredError,
  type Settings,
} from "../../config/settings.js";
import type { AssetKind, PackageKind } from "../../config/selection.js";
import { readState, type State } from "../../config/state.js";
import { CliError } from "../../errors.js";
import type { RuntimeContext } from "../../runtime.js";
import { POSIX_MODE } from "../../shared/constants.js";
import { ifExists, writeAtomic } from "../../shared/files.js";
import { defined } from "../../shared/lookup.js";
import { splitOrigin } from "../../shared/patterns.js";
import { assetKinds } from "../asset-kinds/index.js";
import type { NamedAsset, SyncEvent } from "../environment/events.js";
import {
  updateKeptValues,
  withMovedServers,
} from "../environment/kept-values.js";
import { synchronize } from "../environment/sync.js";
import { locked } from "../environment/transaction.js";
import {
  installedAssets,
  settleUnavailable,
} from "../environment/unavailable.js";
import { placeFinder } from "../environment/foreign-names.js";
import { nameProblem } from "../environment/names.js";
import { deletedAssets } from "../environment/notices.js";
import { renamePackage } from "../workspace/installed.js";
import { ensureLocalWorkspace } from "../imports/local.js";
import { readDirectory, writePackage } from "../workspace/directory.js";
import { assetPath } from "../workspace/format.js";
import { localRepoSource } from "../workspace/repo-source.js";
import { openWorkspaceSource } from "../workspace/workspace-source.js";
import { localMcpNamed } from "../mcps/import.js";

/** An asset that became local, and where its files are now. */
type KeptAsset = {
  id: string;
  /** The ID of the shared asset it was copied from. */
  replaces: string;
  kind: AssetKind;
  name: string;
  path: string;
};

/** Which asset to keep, by its name or ID, and the name to keep it under. */
export type KeepTarget = { kind: AssetKind; name: string; as?: string };

export type KeepResult = { kept: KeptAsset[]; events: SyncEvent[] };

/** One asset's local copy before it is written. */
type LocalCopy = { asset: NamedAsset; name: string } & (
  | { type: "package"; entries: PackageEntry[] }
  | { type: "definition"; text: string }
);

type Machine = { settings: Settings; state: State };

/** What the workspace offers, and what it no longer does, as sync would report it. */
async function offers({ settings, state }: Machine, runtime: RuntimeContext) {
  const source = openWorkspaceSource(settings, runtime);
  if (!source) {
    return { catalog: undefined, events: [] };
  }

  const catalog = await source.catalog();
  const { events } = settleUnavailable({
    catalog,
    selection: selectionState(settings),
    installed: await installedAssets(state),
    hidesAssets: "server" in source.journal,
  });

  return { catalog, events };
}

/** The local copy of an installed Skill or Hook: exactly what is installed. */
async function packageCopy(
  asset: NamedAsset & { kind: PackageKind },
  name: string,
  { state }: Machine,
  runtime: RuntimeContext,
): Promise<LocalCopy> {
  const tree = defined(
    state.installed.find((entry) => entry.id === asset.id),
    `State has no folder for ${asset.name}`,
  );

  const entries = await readDirectory(tree.path, runtime);

  return {
    type: "package",
    asset,
    name,
    entries:
      name === asset.name ? entries : renamePackage(asset.kind, entries, name),
  };
}

function definitionCopy(
  asset: NamedAsset,
  name: string,
  { state }: Machine,
): LocalCopy {
  const definition = mcpDefinitionSchema.safeParse(
    state.mcpDefinitions?.[asset.id],
  );

  if (!definition.success) {
    throw new CliError(
      `${asset.name} was last synced by an older BarnDog, which didn't record enough to make a copy.`,
      "Add it again with barndog mcp add",
    );
  }

  return {
    type: "definition",
    asset,
    name,
    text: stringify(definition.data),
  };
}

const needsName = (asset: NamedAsset, message: string) => {
  const { command } = assetKinds[asset.kind];

  return new CliError(
    message,
    `barndog ${command} keep ${asset.name} --as <new-name>`,
    { choice: "Keep it under a new name" },
  );
};

/** Refuses a name the developer's own local assets already have. */
async function assertNamesFree(
  copies: readonly LocalCopy[],
  folder: string,
  runtime: RuntimeContext,
) {
  for (const { asset, name } of copies) {
    const taken =
      asset.kind === "mcp"
        ? (await localMcpNamed(name, runtime)) !== null
        : await ifExists(
            stat(join(folder, assetPath("org", asset.kind, name))),
          );

    if (taken) {
      throw needsName(
        asset,
        `You already have your own ${assetKinds[asset.kind].one} named ${name}, so ${name === asset.name ? "the one that was shared with you needs another name" : "choose another name"}.`,
      );
    }
  }
}

/**
 * Refuses a new name the kept asset couldn't install under. Sync would skip
 * it there, after the version it replaces is gone.
 */
async function assertInstallable(
  asset: NamedAsset,
  name: string,
  { settings, state }: Machine,
  runtime: RuntimeContext,
) {
  const { kind } = asset;
  if (kind === "hook") {
    // Hooks don't share a namespace, so only the shape matters.
    const { validName, nameRule } = assetKinds.hook;
    if (!validName(name)) {
      throw needsName(asset, `${nameRule}.`);
    }

    return;
  }

  const others = [...(await installedAssets(state))].filter(
    ([id]) => id !== asset.id,
  );

  const problem = await nameProblem(name, {
    kind,
    byBarnDog: others.some(
      ([, other]) => other.kind === kind && other.name === name,
    ),
    in: placeFinder(
      { harnesses: settings.harnesses, state, reserved: undefined },
      runtime,
    ),
  });

  if (problem) {
    throw needsName(asset, problem);
  }
}

async function writeCopy(
  copy: LocalCopy,
  path: string,
  runtime: RuntimeContext,
) {
  if (copy.type === "package") {
    await mkdir(dirname(path), { recursive: true });
    await writePackage(path, copy.entries, runtime);

    return;
  }

  await mkdir(dirname(path), { recursive: true });
  await writeAtomic(path, copy.text, { mode: POSIX_MODE.regularFile });
}

/**
 * Writes the copies, stops selecting the assets they replace and syncs. If
 * anything fails, the copies go and the selection is what it was.
 */
async function replaceWithCopies(
  assets: readonly { asset: NamedAsset; name: string }[],
  machine: Machine,
  selectionChange: (settings: Settings) => Settings,
  runtime: RuntimeContext,
): Promise<KeepResult> {
  const { settings } = machine;
  const copies: LocalCopy[] = [];
  for (const { asset, name } of assets) {
    const { kind } = asset;
    copies.push(
      kind === "mcp"
        ? definitionCopy(asset, name, machine)
        : await packageCopy({ ...asset, kind }, name, machine, runtime),
    );
  }

  const workspace = await ensureLocalWorkspace(runtime);
  await assertNamesFree(copies, workspace.path, runtime);

  const placed = copies.map((copy) => ({
    copy,
    path: join(workspace.path, assetPath("org", copy.asset.kind, copy.name)),
  }));

  const latest = (await readSettings(runtime.home)) ?? settings;
  const servers: { from: string; to: string }[] = [];
  const carry = (moves: { from: string; to: string }[]) =>
    updateKeptValues(
      (secrets) =>
        withMovedServers(
          secrets,
          moves.map((move) => ({ ...move, copy: false })),
        ),
      runtime,
    );

  try {
    for (const { copy, path } of placed) {
      await writeCopy(copy, path, runtime);
    }

    const model = await localRepoSource(workspace, runtime).model();
    const kept = placed.map(({ copy, path }): KeptAsset => {
      const { id } = defined(
        model.assets.find(
          (asset) =>
            asset.path === assetPath("org", copy.asset.kind, copy.name),
        ),
        `The local folder has no ${copy.name} after writing it`,
      );

      const problem = model.invalid.get(id);
      if (problem) {
        throw new CliError(
          `BarnDog can't use the installed copy of ${copy.asset.name}, which was edited by hand: ${problem}`,
          "Fix that, then keep it again.",
        );
      }

      return {
        id,
        replaces: copy.asset.id,
        kind: copy.asset.kind,
        name: copy.name,
        path,
      };
    });

    servers.push(
      ...kept
        .filter(({ kind }) => kind === "mcp")
        .map(({ id, replaces }) => ({ from: replaces, to: id })),
    );

    if (servers.length) {
      await carry(servers);
    }

    await saveSettings(selectionChange(latest), runtime.home);

    return {
      kept,
      events: await synchronize(undefined, runtime, undefined, {
        prompt: false,
        replaced: new Set(kept.map(({ replaces }) => replaces)),
      }),
    };
  } catch (error) {
    for (const { path } of placed) {
      await rm(path, { recursive: true, force: true });
    }

    if (servers.length) {
      await carry(servers.map(({ from, to }) => ({ from: to, to: from })));
    }

    await saveSettings(latest, runtime.home);

    throw error;
  }
}

/** Excluded, so the shared one doesn't come back beside the copy if access returns. */
function deselected(settings: Settings, assets: readonly NamedAsset[]) {
  const selection = selectionState(settings);
  const ids = new Set(assets.map((asset) => asset.id));

  return withSelection(settings, {
    ...selection,
    individualAssetIds: selection.individualAssetIds.filter(
      (id) => !ids.has(id),
    ),
    excludedAssetIds: [...new Set([...selection.excludedAssetIds, ...ids])],
  });
}

async function readMachine(runtime: RuntimeContext): Promise<Machine> {
  const settings = await readSettings(runtime.home);
  if (!settings) {
    throw new SetupRequiredError();
  }

  return { settings, state: await readState(runtime.home) };
}

/** Why there is nothing to keep under `target`. */
async function nothingToKeep(
  { kind, name }: KeepTarget,
  { catalog, events }: Awaited<ReturnType<typeof offers>>,
  runtime: RuntimeContext,
) {
  const { one, command } = assetKinds[kind];
  const named = (asset: { kind: AssetKind; name: string; id: string }) =>
    asset.kind === kind && [asset.name, asset.id].includes(name);

  if (catalog?.assets.some(named)) {
    return new CliError(
      `${name} is still shared with you, so it keeps updating.`,
      `barndog ${command} fork ${name} --target me`,
      { choice: "Make a separate copy of it" },
    );
  }

  const deleted = [
    ...events.flatMap((event) =>
      event.type === "deleted" ? [event.asset] : [],
    ),
    ...(await deletedAssets(runtime.home)),
  ].find(named);

  return deleted
    ? new CliError(`${deleted.name} was deleted from your workspace.`)
    : new CliError(
        `No ${one} named ${name} is installed on this machine.`,
        `barndog ${command} list`,
      );
}

/** Keeps one asset that is no longer shared. */
export function keepAsset(
  target: KeepTarget,
  runtime: RuntimeContext,
): Promise<KeepResult> {
  return locked(runtime, async () => {
    const machine = await readMachine(runtime);
    const offered = await offers(machine, runtime);
    const lost = offered.events.flatMap((event) => {
      if (event.type === "lost-access") {
        return [event.asset];
      }

      return event.type === "lost-set" ? event.assets : [];
    });

    const matches = [
      ...new Map(
        lost
          .filter(
            ({ kind, name, id }) =>
              kind === target.kind && [name, id].includes(target.name),
          )
          .map((asset) => [asset.id, asset]),
      ).values(),
    ];

    const [asset] = matches;
    if (!asset) {
      throw await nothingToKeep(target, offered, runtime);
    }

    const { many, command } = assetKinds[target.kind];
    if (matches.length > 1) {
      throw new CliError(
        `${matches.length} ${many} named ${target.name} are no longer shared with you. Say which one by its ID: ${matches.map(({ id }) => id).join(", ")}.`,
        `barndog ${command} keep ${asset.id}`,
      );
    }

    const name = target.as ?? asset.name;
    if (name !== asset.name) {
      await assertInstallable(asset, name, machine, runtime);
    }

    return replaceWithCopies(
      [{ asset, name }],
      machine,
      (settings) => deselected(settings, [asset]),
      runtime,
    );
  });
}

/** Keeps everything a set installed before it stopped being shared, and unsubscribes. */
export function keepSet(
  origin: string,
  runtime: RuntimeContext,
): Promise<KeepResult> {
  return locked(runtime, async () => {
    const machine = await readMachine(runtime);
    const { type, value } = splitOrigin(origin);
    const { events } = await offers(machine, runtime);
    const lost = events.flatMap((event) =>
      event.type === "lost-set" &&
      event.scope.type === type &&
      event.scope.id === value
        ? [event]
        : [],
    );

    const [set] = lost;
    if (!set) {
      throw new CliError(
        `${origin} isn't a set that stopped being shared with you. barndog doctor lists those, with the command to run.`,
        "barndog doctor",
      );
    }

    return replaceWithCopies(
      set.assets.map((asset) => ({ asset, name: asset.name })),
      machine,
      (settings) => {
        const next = deselected(settings, set.assets);
        const selection = selectionState(next);

        return withSelection(next, {
          ...selection,
          subscriptions: selection.subscriptions.filter(
            ({ scope }) =>
              scope.type !== set.scope.type || scope.id !== set.scope.id,
          ),
        });
      },
      runtime,
    );
  });
}
