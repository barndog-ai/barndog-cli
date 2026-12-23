/**
 * Finds the Skills and MCP servers BarnDog is about to install under a name a
 * coding tool already uses for one of the developer's own, and settles each
 * before staging, so a sync never stops halfway on a folder or entry BarnDog
 * didn't install.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";

import type { State } from "../../config/state.js";
import { nativeFile, skillDirectory } from "../../harnesses/registry.js";
import type { Harness } from "../../harnesses/types.js";
import type { RuntimeContext } from "../../runtime.js";
import { ifExists, readIfExists } from "../../shared/files.js";
import { assetKinds } from "../asset-kinds/index.js";
import type { SelectionResult } from "../asset-selection/types.js";
import { mcpServerNames } from "../native/configuration.js";
import { originLabel } from "../server/origin.js";
import { nativeAssetKey } from "../native/asset-key.js";
import type { ForeignPlace, SyncEvent } from "./events.js";
import {
  installedName,
  prefixedName,
  type NamedAsset,
  type NamedKind,
} from "./names.js";

/** A BarnDog asset whose installed name a coding tool already uses for something of the developer's. */
export type ForeignClash = {
  kind: NamedKind;
  name: string;
  asset: Pick<NamedAsset, "id" | "name" | "origin">;
  places: ForeignPlace[];
  /** The developer's copies as `barndog adopt --only` names them, one per place. */
  keys: string[];
  /** The name BarnDog's copy would take instead; undefined when that name is taken too. */
  rename?: string;
};

/**
 * How the developer settles a clash with something of their own: install
 * BarnDog's under another name, leave BarnDog's out, or let BarnDog adopt
 * theirs. Rename and skip are saved; adopting is done by the caller after the
 * sync, which leaves BarnDog's copy out for this run.
 */
export type ForeignChoice =
  "rename-incoming" | "skip-incoming" | "adopt-existing";

/** Asks what to do about one clash; without one, BarnDog's copy is skipped for this run. */
export type ForeignResolver = (clash: ForeignClash) => Promise<ForeignChoice>;

export type SettledForeignNames = {
  localNames: Record<string, string>;
  disabledAssetIds: string[];
  /** Left out of this run only, whether skipped or waiting to be adopted. */
  skipped: Set<string>;
  events: SyncEvent[];
};

/** A tool's MCP settings file and the server names it already holds. */
type ServerNames = (harness: Harness) => {
  file: string;
  names: Promise<Set<string>>;
};

/** Reads the MCP server names each tool's settings file already holds, once per file. */
function serverNames(runtime: RuntimeContext): ServerNames {
  const { home } = runtime;

  const files = new Map<string, Promise<Set<string>>>();

  return (harness: Harness) => {
    const file = nativeFile(harness, "mcp", home);
    let names = files.get(file);
    if (!names) {
      names = readIfExists(file).then(
        (text) =>
          new Set(text === null ? [] : mcpServerNames(harness, file, text)),
      );

      files.set(file, names);
    }

    return { file, names };
  };
}

/**
 * Where each tool already has something of the developer's under `name`.
 * BarnDog's own links and entries, recorded in `state.json`, don't count.
 */
async function foreignPlaces(
  input: {
    kind: NamedKind;
    name: string;
    harnesses: readonly Harness[];
    state: State;
    servers: ServerNames;
  },
  runtime: RuntimeContext,
): Promise<ForeignPlace[]> {
  const { home } = runtime;
  const { kind, name, harnesses, state, servers } = input;

  const places: ForeignPlace[] = [];
  for (const harness of harnesses) {
    if (kind === "skill") {
      const path = join(skillDirectory(harness, home), name);
      if (
        !state.links.some((link) => link.target === path) &&
        (await ifExists(lstat(path))) !== null
      ) {
        places.push({ harness, location: path });
      }

      continue;
    }

    const { file, names } = servers(harness);
    if (
      (await names).has(name) &&
      !state.native.some(
        (entry) =>
          entry.kind === "mcp" && entry.file === file && entry.key === name,
      )
    ) {
      places.push({ harness, location: file });
    }
  }

  return places;
}

/**
 * Settles every clash with the developer's own Skills and MCP servers. With a
 * resolver each rename or skip is saved; without one, BarnDog's copy is left
 * out of this run and an event says how to fix it.
 */
export async function settleForeignNames(
  input: {
    assets: SelectionResult["assets"];
    /** Assets already left out of this run. */
    skipped: ReadonlySet<string>;
    /** Asset ID → why the workspace's copy can't be installed. */
    invalid: ReadonlyMap<string, string>;
    state: State;
    /** `localNames` after BarnDog's own clashes were settled. */
    localNames: Record<string, string>;
    /** `localNames` as `config.yaml` has them, before this sync. */
    savedNames: Record<string, string>;
    harnesses: readonly Harness[];
    resolver: ForeignResolver | undefined;
  },
  runtime: RuntimeContext,
): Promise<SettledForeignNames> {
  const { assets, invalid, state, harnesses, resolver } = input;

  const servers = serverNames(runtime);
  let localNames = { ...input.localNames };
  const skipped = new Set(input.skipped);
  const disabled: string[] = [];
  const events: SyncEvent[] = [];

  // An invalid asset installs nothing new, so it takes no name from anyone.
  const candidates = assets.flatMap(({ asset, enabled }) =>
    enabled &&
    asset.kind !== "hook" &&
    !invalid.has(asset.id) &&
    !skipped.has(asset.id)
      ? [{ ...asset, kind: asset.kind }]
      : [],
  );

  const barnDogInstalls = (kind: NamedKind, name: string, id: string) =>
    candidates.some(
      (other) =>
        other.id !== id &&
        other.kind === kind &&
        !skipped.has(other.id) &&
        installedName(other, localNames) === name,
    );

  /** Whether `asset` can install as `name`: valid, and neither BarnDog nor the developer has it. */
  const nameIsFree = async (
    asset: { id: string; kind: NamedKind },
    name: string,
  ) =>
    assetKinds[asset.kind].validName(name) &&
    !barnDogInstalls(asset.kind, name, asset.id) &&
    !(
      await foreignPlaces(
        { kind: asset.kind, name, harnesses, state, servers },
        runtime,
      )
    ).length;

  for (const asset of candidates) {
    const { kind } = asset;
    const name = installedName(asset, localNames);
    const places = await foreignPlaces(
      { kind, name, harnesses, state, servers },
      runtime,
    );

    if (!places.length) {
      continue;
    }

    // Settling BarnDog's own clashes drops an automatic rename once no other
    // asset of BarnDog's wants the name; the developer's copy still does.
    const saved = input.savedNames[asset.id];
    if (saved && saved !== name && (await nameIsFree(asset, saved))) {
      localNames = { ...localNames, [asset.id]: saved };
      continue;
    }

    const candidate = prefixedName(asset);
    const renameFree =
      candidate !== name && (await nameIsFree(asset, candidate));

    const clash: ForeignClash = {
      kind,
      name,
      asset: { id: asset.id, name: asset.name, origin: asset.origin },
      places,
      keys: places.map((place) =>
        nativeAssetKey({ harness: place.harness, kind, name }),
      ),
      rename: renameFree ? candidate : undefined,
    };

    let choice: ForeignChoice = resolver
      ? await resolver(clash)
      : "skip-incoming";

    if (choice === "rename-incoming" && !clash.rename) {
      choice = "skip-incoming";
    }

    if (choice === "rename-incoming" && clash.rename) {
      localNames = { ...localNames, [asset.id]: clash.rename };
      continue;
    }

    skipped.add(asset.id);
    if (choice === "adopt-existing") {
      continue;
    }

    if (resolver) {
      disabled.push(asset.id);
      continue;
    }

    events.push({
      type: "foreign",
      kind,
      name,
      origin: originLabel(asset.origin),
      places,
      keys: clash.keys,
      rename: clash.rename,
    });
  }

  return { localNames, disabledAssetIds: disabled, skipped, events };
}
