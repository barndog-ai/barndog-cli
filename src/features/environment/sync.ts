import type { RuntimeContext } from "../../runtime.js";
import { dirname, resolve } from "node:path";
import { readState } from "../../config/state.js";
import {
  readSettings,
  settingsText,
  SetupRequiredError,
  type Settings,
} from "../../config/settings.js";
import { CliError, friendlyMessage } from "../../errors.js";
import { type ClashResolver } from "./names.js";
import { selectionState, withSelection } from "../../config/environment.js";
import type { SyncEvent } from "./events.js";
import { heldName, settleNames } from "./settle-names.js";
import {
  linksStillOurs,
  placeFinder,
  settleForeignNames,
  type ForeignResolver,
  type ReservedName,
} from "./foreign-names.js";
import { stageAssets } from "./stage.js";
import { mcpDefinitions, mcpRecords } from "./mcp-records.js";
import { assertSupportedConfigHomes, startupEntries } from "./own-entries.js";
import { resolveAssets } from "../asset-selection/index.js";
import { pruneCache } from "../workspace/packages.js";
import { followImports } from "../imports/local.js";
import { localOverlay } from "../workspace/overlay.js";
import { openWorkspaceSource } from "../workspace/workspace-source.js";
import { installedAssets, settleUnavailable } from "./unavailable.js";
import { finishMoves } from "./moves.js";
import { keptValues } from "./kept-values.js";
import {
  type RefreshPolicy,
  type WorkspaceSource,
} from "../workspace/source.js";
import { locked, transact, type Write } from "./transaction.js";
import {
  assertInstalledUntouched,
  linkWrites,
  nativeWrites,
  entryNames,
  stateText,
  treeWrites,
} from "./writes.js";
import { fileText } from "../../shared/files.js";
import type { AssetCatalog } from "../asset-selection/types.js";
import { barndogPaths, localWorkspaceFiles } from "../../config/paths.js";

/** Looks up installed names from state, for checks made outside a sync. */
export async function installedNames(runtime: RuntimeContext) {
  const { home } = runtime;

  const { links, native } = await readState(home);

  return (id: string) => heldName(id, links, native);
}

/**
 * Synchronization overrides for source reads, clash resolution and dry runs;
 * checkpoint runs during transaction application.
 */
export type SyncOptions = {
  checkpoint?: (index: number) => Promise<void>;
  catalog?: AssetCatalog;
  dryRun?: boolean;
  /** false never prompts, even when a terminal resolver is registered; a resolver given here still decides. */
  prompt?: boolean;
  resolveClash?: ClashResolver;
  /** Settles a clash with a Skill or MCP server of the developer's own. */
  resolveForeign?: ForeignResolver;
  /** Names the developer's own assets are about to take back. */
  reserved?: readonly ReservedName[];
  /** How a repo-backed workspace looks for new commits. */
  refresh?: RefreshPolicy;
  source?: WorkspaceSource;
  /** Assets whose installed copy may go even when edited by hand, because a copy of it was made. */
  replaced?: ReadonlySet<string>;
};

/** The CLI registers terminal prompts here; library callers default to skipping. */
export const clashPrompt: {
  resolver?: ClashResolver;
  foreign?: ForeignResolver;
} = {};

/** Who settles name clashes this run; nobody for a dry run, and no prompt for `prompt: false`. */
function resolvers(options: SyncOptions): {
  clash?: ClashResolver;
  foreign?: ForeignResolver;
} {
  if (options.dryRun) {
    return {};
  }

  const prompts = options.prompt === false ? {} : clashPrompt;

  return {
    clash: options.resolveClash ?? prompts.resolver,
    foreign: options.resolveForeign ?? prompts.foreign,
  };
}

/**
 * Locks the environment, plans harness updates and applies journaled writes;
 * dry runs return planned events.
 */
export async function synchronize(
  configPath: string | undefined,
  runtime: RuntimeContext,
  override?: Settings,
  options: SyncOptions = {},
): Promise<SyncEvent[]> {
  runtime = { ...runtime, home: resolve(runtime.cwd, runtime.home) };
  const { home } = runtime;

  return locked(runtime, async () => {
    const path = resolve(
      runtime.cwd,
      configPath ?? barndogPaths(home).settings,
    );

    const settings = override ?? (await readSettings(home, path));
    if (!settings) {
      throw new SetupRequiredError();
    }

    assertSupportedConfigHomes(settings.harnesses, runtime);

    const stateFile = barndogPaths(home).state;
    const rawState = await fileText(stateFile);

    const recorded = await readState(home);
    const before = {
      ...recorded,
      links: await linksStillOurs(recorded.links),
    };

    const { native: oldNative, installed: installedState } = before;

    let selection = selectionState(settings);
    const local = settings.localWorkspace;
    const followNotices =
      local && !options.dryRun
        ? await followImports(
            local.path,
            options.refresh ?? "always",
            runtime,
          ).catch((error: unknown) => [
            `Imported assets weren't checked for updates, because ${localWorkspaceFiles(local.path).sources} couldn't be read: ${friendlyMessage(error)}`,
          ])
        : [];

    let source =
      options.source ??
      openWorkspaceSource(settings, runtime, {
        refresh: options.refresh,
      });

    if (
      !source &&
      (selection.subscriptions.length || selection.individualAssetIds.length)
    ) {
      throw new CliError(
        "Your selection includes assets from a BarnDog server, but this machine isn't connected to one.",
        "barndog init",
      );
    }

    let catalog = source
      ? (options.catalog ?? (await source.catalog()))
      : { assets: [], distributions: [] };

    const moves = await finishMoves({
      settings,
      source,
      catalog,
      selection,
      options,
      configPath,
      runtime,
    });

    ({ source, catalog, selection } = moves);
    const overlay = localOverlay(settings, runtime);

    const installedHere = await installedAssets(before);
    const available = settleUnavailable({
      catalog,
      selection,
      installed: installedHere,
      hidesAssets: !!source && "server" in source.journal,
    });

    ({ catalog, selection } = available);

    const invalid: ReadonlyMap<string, string> = new Map([
      ...((await source?.invalidAssets()) ?? []),
      ...available.kept,
    ]);

    let effective = resolveAssets(catalog, selection);

    const events: SyncEvent[] = [
      ...new Set([
        ...followNotices,
        ...moves.notices,
        ...(source?.notices() ?? []),
        ...((await source?.warnings?.()) ?? []),
        ...((await overlay?.warnings?.()) ?? []),
      ]),
    ].map((message) => ({
      type: "notice",
      message,
    }));

    events.push(...available.events);

    const ask = resolvers(options);
    const savedNames = settings.localNames ?? {};
    const { harnesses } = settings;
    const placesOf = placeFinder(
      { harnesses, state: before, reserved: options.reserved },
      runtime,
    );

    const settled = await settleNames(
      {
        assets: effective.assets,
        invalid,
        state: before,
        savedNames,
        resolver: ask.clash,
        takenIn: placesOf,
      },
      runtime,
    );

    const foreign = await settleForeignNames({
      assets: effective.assets,
      // Whatever was just turned down isn't asked about again.
      skipped: new Set([...settled.skipped, ...settled.disabledAssetIds]),
      invalid,
      state: before,
      localNames: settled.localNames,
      savedNames,
      harnesses,
      placesOf,
      resolver: ask.foreign,
    });

    const { vanished } = settled;
    const { localNames, skipped } = foreign;
    events.push(...settled.events, ...foreign.events);
    selection = {
      ...selection,
      disabledAssetIds: [
        ...new Set([
          ...selection.disabledAssetIds,
          ...settled.disabledAssetIds,
          ...foreign.disabledAssetIds,
        ]),
      ],
    };

    effective = resolveAssets(catalog, selection);

    const staged = await stageAssets({
      assets: effective.assets,
      invalid,
      vanished,
      skipped,
      keptIn: foreign.keptIn,
      localNames,
      state: before,
      source,
      harnesses: settings.harnesses,
      kept: await keptValues(runtime),
      runtime,
    });

    const { links: desired, native, trees } = staged;
    const mcpServers = await mcpRecords({
      assets: effective.assets,
      previous: before.mcpServers,
      definitions: staged.definitions,
      invalid,
      vanished,
      localNames,
      source,
    });

    // What stays without access has its own event, with the reason and the choices.
    events.push(
      ...staged.events.filter(
        (event) => event.type !== "invalid" || !available.kept.has(event.id),
      ),
    );

    native.push(...startupEntries(settings, runtime, { knowledge: !!source }));

    const nativeName = entryNames([
      ...[...installedHere].map(([id, { name }]) => [id, name] as const),
      // Still known after being deselected, unlike the effective set below.
      ...catalog.assets.map((a) => [a.id, a.name] as const),
      ...effective.assets.map((e) => [e.asset.id, e.asset.name] as const),
    ]);

    const offered = new Set(catalog.assets.map((asset) => asset.id));
    await assertInstalledUntouched(
      installedState.filter((tree) => !options.replaced?.has(tree.id)),
      settings,
      runtime,
      (id) => {
        const kept = available.kept.has(id) && installedHere.get(id);
        if (kept) {
          return { type: "lost-access", name: kept.name };
        }

        return { type: offered.has(id) ? "offered" : "gone" };
      },
    );

    const installedFolders = await treeWrites(installedState, trees, runtime);
    const links = await linkWrites(
      before.links,
      desired,
      installedFolders.updated,
    );

    const settingsFiles = await nativeWrites(oldNative, native, {
      trees,
      updated: installedFolders.updated,
      nameOf: nativeName,
      platform: runtime.platform,
    });

    events.push(...links.events, ...settingsFiles.events);
    const writes: Write[] = [
      ...installedFolders.writes,
      ...links.writes,
      ...settingsFiles.writes,
      {
        kind: "file",
        path: stateFile,
        before: rawState,
        after: stateText({
          links: desired,
          native,
          trees,
          mcpServers,
          mcpDefinitions: mcpDefinitions(
            mcpServers,
            staged.definitions,
            before.mcpDefinitions,
          ),
        }),
      },
    ];

    // Explicit overrides are one-shot delivery inputs, never a change to default preferences.
    if (!configPath) {
      const next = source
        ? withSelection(moves.settings, selection)
        : { ...moves.settings };

      if (Object.keys(localNames).length) {
        next.localNames = localNames;
      } else {
        delete next.localNames;
      }

      writes.push({
        kind: "file",
        path: barndogPaths(home).settings,
        before: await fileText(barndogPaths(home).settings),
        after: settingsText(next),
      });
    }

    if (options.dryRun) {
      return events;
    }

    await transact(runtime, writes, source?.journal, options.checkpoint);
    // Only versions the installed folders were just filled from are worth keeping.
    if (source) {
      for (const key of [source.cacheKey, ...(source.extraCacheKeys ?? [])]) {
        await pruneCache(
          key,
          runtime,
          new Set(trees.map((tree) => dirname(tree.source))),
        ).catch(() => 0);
      }
    }

    return events;
  });
}
