/**
 * `skills keep`, `hooks keep`, `mcp keep` and `sets keep`: turns assets that
 * are no longer shared with the developer into their own local ones. The
 * installed version becomes the local copy, which sync never replaces, even
 * if access returns.
 */
import { mkdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import {
  hookManifestSchema,
  mcpDefinitionSchema,
} from "@barndog-ai/api-contract";
import type { PackageEntry } from "@barndog-ai/api-contract/package";
import { parse, stringify } from "yaml";

import { selectionState, withSelection } from "../../config/environment.js";
import {
  readSettings,
  saveSettings,
  SetupRequiredError,
  type Settings,
} from "../../config/settings.js";
import type { AssetKind } from "../../config/selection.js";
import { readState, type State } from "../../config/state.js";
import { CliError } from "../../errors.js";
import type { RuntimeContext } from "../../runtime.js";
import { POSIX_MODE } from "../../shared/constants.js";
import { writeAtomic } from "../../shared/files.js";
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
import { settleUnavailable } from "../environment/unavailable.js";
import { assertInstalledUntouched } from "../environment/writes.js";
import { assertFree, ensureLocalWorkspace } from "../imports/local.js";
import { readDirectory, writePackage } from "../workspace/directory.js";
import { assetPath } from "../workspace/format.js";
import { localRepoSource } from "../workspace/repo-source.js";
import { openWorkspaceSource } from "../workspace/workspace-source.js";
import { localMcpNamed } from "../mcps/import.js";

/** An asset that became local, and where its files are now. */
type KeptAsset = { kind: AssetKind; name: string; path: string };

export type KeepResult = { kept: KeptAsset[]; events: SyncEvent[] };

/** One asset's local copy before it is written. */
type LocalCopy = { asset: NamedAsset; name: string } & (
  | { type: "package"; entries: PackageEntry[] }
  | { type: "definition"; text: string }
);

type Machine = { settings: Settings; state: State };

/** What is no longer available to the developer here, as sync would report it. */
async function lostHere({ settings, state }: Machine, runtime: RuntimeContext) {
  const source = openWorkspaceSource(settings, runtime);
  if (!source) {
    return [];
  }

  const { events } = settleUnavailable({
    catalog: await source.catalog(),
    selection: selectionState(settings),
    state,
    hidesAssets: "server" in source.journal,
  });

  return events;
}

/** The local copy of an installed Skill or Hook: exactly what is installed. */
async function packageCopy(
  asset: NamedAsset,
  { state }: Machine,
  runtime: RuntimeContext,
): Promise<LocalCopy> {
  const tree = defined(
    state.installed.find((entry) => entry.id === asset.id),
    `State has no folder for ${asset.name}`,
  );

  // An installed Hook's folder may be suffixed, and its manifest names it.
  const name =
    asset.kind === "hook"
      ? hookManifestSchema.parse(
          parse(await readFile(join(tree.path, "hook.yaml"), "utf8")),
        ).name
      : basename(tree.path);

  return {
    type: "package",
    asset,
    name,
    entries: await readDirectory(tree.path, runtime),
  };
}

function definitionCopy(asset: NamedAsset, { state }: Machine): LocalCopy {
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
    name: asset.name,
    text: stringify(definition.data),
  };
}

async function assertNamesFree(
  copies: readonly LocalCopy[],
  folder: string,
  runtime: RuntimeContext,
) {
  for (const { asset, name } of copies) {
    if (asset.kind !== "mcp") {
      await assertFree(
        join(folder, assetPath("org", asset.kind, name)),
        asset.kind,
        name,
      );
    } else if ((await localMcpNamed(name, runtime)) !== null) {
      throw new CliError(
        `A local MCP server named ${name} already exists.`,
        `barndog mcp remove ${name}`,
      );
    }
  }
}

async function writeCopy(
  copy: LocalCopy,
  path: string,
  runtime: RuntimeContext,
) {
  if (copy.type === "package") {
    // An empty folder may be there; the writer wants to create it.
    await rm(path, { recursive: true, force: true });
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
  assets: readonly NamedAsset[],
  machine: Machine,
  selectionChange: (settings: Settings) => Settings,
  runtime: RuntimeContext,
): Promise<KeepResult> {
  const { settings, state } = machine;

  // Sync replaces the installed folders, so it must be allowed to.
  await assertInstalledUntouched(state.installed, settings, runtime);

  const copies: LocalCopy[] = [];
  for (const asset of assets) {
    copies.push(
      asset.kind === "mcp"
        ? definitionCopy(asset, machine)
        : await packageCopy(asset, machine, runtime),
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
    for (const { copy } of placed.filter(
      ({ copy }) => copy.asset.kind === "mcp",
    )) {
      servers.push({
        from: copy.asset.id,
        to: defined(
          model.assets.find(
            (asset) => asset.path === assetPath("org", "mcp", copy.name),
          )?.id,
          `The local folder has no ${copy.name} after writing it`,
        ),
      });
    }

    if (servers.length) {
      await carry(servers);
    }

    await saveSettings(selectionChange(latest), runtime.home);

    return {
      kept: placed.map(({ copy, path }) => ({
        kind: copy.asset.kind,
        name: copy.name,
        path,
      })),
      events: await synchronize(undefined, runtime, undefined, {
        prompt: false,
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

/** Keeps one asset that is no longer shared, by its name or ID. */
export function keepAsset(
  target: { kind: AssetKind; name: string },
  runtime: RuntimeContext,
): Promise<KeepResult> {
  return locked(runtime, async () => {
    const machine = await readMachine(runtime);
    const events = await lostHere(machine, runtime);
    const lost = events.flatMap((event) => {
      if (event.type === "lost-access") {
        return [event.asset];
      }

      return event.type === "lost-set" ? event.assets : [];
    });

    const asset = lost.find(
      ({ kind, name, id }) =>
        kind === target.kind && [name, id].includes(target.name),
    );

    if (!asset) {
      const { one, command } = assetKinds[target.kind];

      throw new CliError(
        `No ${one} named ${target.name} on this machine has stopped being shared with you. One that is still shared keeps updating; to get your own copy of it, fork it.`,
        `barndog ${command} fork ${target.name} --target me`,
      );
    }

    return replaceWithCopies(
      [asset],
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
    const lost = (await lostHere(machine, runtime)).flatMap((event) =>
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
      set.assets,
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
