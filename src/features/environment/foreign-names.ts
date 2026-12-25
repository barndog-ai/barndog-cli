/**
 * Finds the Skills and MCP servers BarnDog is about to install under a name a
 * coding tool already uses for one of the developer's own, and settles each
 * before staging, so a sync never stops halfway on a folder or entry BarnDog
 * didn't install.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";

import type { Link, State } from "../../config/state.js";
import { nativeFile, skillDirectory } from "../../harnesses/registry.js";
import type { Harness } from "../../harnesses/types.js";
import type { RuntimeContext } from "../../runtime.js";
import { ifExists, readIfExists } from "../../shared/files.js";
import type { SelectionResult } from "../asset-selection/types.js";
import { mcpServerNames } from "../native/configuration.js";
import { originLabel } from "../server/origin.js";
import { nativeAssetKey } from "../native/asset-key.js";
import type { ForeignPlace, SyncEvent } from "./events.js";
import {
  installedName,
  nameProblem,
  suggestedNames,
  type NamedAsset,
  type NamedKind,
  type NameProblem,
  type Rename,
} from "./names.js";

/** A BarnDog asset whose installed name a coding tool already uses for something of the developer's. */
export type ForeignClash = {
  kind: NamedKind;
  name: string;
  asset: Pick<NamedAsset, "id" | "name" | "origin">;
  /** The tools this sync installs into. */
  harnesses: readonly Harness[];
  places: ForeignPlace[];
  /** The tools without a clash where BarnDog's copy is installed already. */
  keptIn: Harness[];
  /** The developer's copies as `barndog adopt --only` names them, one per place. */
  keys: string[];
  /** A free name BarnDog's copy could take instead; undefined when none we'd suggest is. */
  rename?: string;
  nameProblem: NameProblem;
};

/**
 * How the developer settles a clash with something of their own: install
 * BarnDog's under another name, leave BarnDog's out, let BarnDog adopt theirs,
 * or set theirs aside for BarnDog's. Rename and skip are saved; the caller does
 * the other two after the sync, which installs BarnDog's copy nowhere new.
 */
export type ForeignChoice =
  | Rename<"incoming">
  | "skip-incoming"
  | "adopt-existing"
  | "set-aside-existing";

/**
 * Decides one clash. Without a resolver, or when it leaves the clash undecided
 * (undefined), BarnDog's copy installs nowhere new in this run.
 */
export type ForeignResolver = (
  clash: ForeignClash,
) => Promise<ForeignChoice | undefined>;

export type SettledForeignNames = {
  localNames: Record<string, string>;
  disabledAssetIds: string[];
  /** Installed nowhere in this run only, whether skipped or waiting for what the caller does next. */
  skipped: Set<string>;
  /**
   * Assets installed nowhere new in this run, by asset ID, and the tools that
   * have them already. Those keep them, so a clash in one tool never takes an
   * asset out of another.
   */
  keptIn: Map<string, readonly Harness[]>;
  events: SyncEvent[];
};

/**
 * A name in one tool that the developer's own asset is about to take back, so
 * a sync leaves it free even where BarnDog's copy holds it now.
 */
export type ReservedName = { harness: Harness; kind: NamedKind; name: string };

/**
 * The Skill links that are still BarnDog's. A folder or file at a link's path
 * was put there by the developer since, so it's theirs, not a changed link.
 */
export async function linksStillOurs(links: readonly Link[]): Promise<Link[]> {
  const ours: Link[] = [];
  for (const link of links) {
    const info = await ifExists(lstat(link.target));
    if (!info || info.isSymbolicLink()) {
      ours.push(link);
    }
  }

  return ours;
}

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
 * Where each tool already has something of the developer's under `name`, or is
 * about to get it back. BarnDog's own links and entries, recorded in
 * `state.json`, don't count.
 */
async function foreignPlaces(
  input: {
    kind: NamedKind;
    name: string;
    harnesses: readonly Harness[];
    state: State;
    reserved: readonly ReservedName[] | undefined;
    servers: ServerNames;
  },
  runtime: RuntimeContext,
): Promise<ForeignPlace[]> {
  const { home } = runtime;
  const { kind, name, harnesses, state, servers } = input;

  const places: ForeignPlace[] = [];
  for (const harness of harnesses) {
    const reserved = input.reserved?.some(
      (own) =>
        own.harness === harness && own.kind === kind && own.name === name,
    );

    if (kind === "skill") {
      const path = join(skillDirectory(harness, home), name);
      if (
        reserved ||
        (!state.links.some((link) => link.target === path) &&
          (await ifExists(lstat(path))) !== null)
      ) {
        places.push({ harness, location: path });
      }

      continue;
    }

    const { file, names } = servers(harness);
    if (
      reserved ||
      ((await names).has(name) &&
        !state.native.some(
          (entry) =>
            entry.kind === "mcp" && entry.file === file && entry.key === name,
        ))
    ) {
      places.push({ harness, location: file });
    }
  }

  return places;
}

/** Finds the developer's own assets by name, reading each settings file once. */
export type FindPlaces = (
  kind: NamedKind,
  name: string,
) => Promise<ForeignPlace[]>;

export function placeFinder(
  input: {
    harnesses: readonly Harness[];
    state: State;
    reserved: readonly ReservedName[] | undefined;
  },
  runtime: RuntimeContext,
): FindPlaces {
  const servers = serverNames(runtime);

  return (kind, name) =>
    foreignPlaces({ ...input, kind, name, servers }, runtime);
}

/** The tools without a clash that `state.json` says have the asset, under any name. */
const worksIn = (
  id: string,
  places: readonly ForeignPlace[],
  harnesses: readonly Harness[],
  state: State,
): Harness[] =>
  harnesses.filter(
    (harness) =>
      [...state.links, ...state.native].some(
        (entry) => entry.id === id && entry.harness === harness,
      ) && !places.some((place) => place.harness === harness),
  );

/**
 * Settles every clash with the developer's own Skills and MCP servers. With a
 * resolver each rename or skip is saved; without one, BarnDog's copy is
 * installed nowhere new in this run and an event says how to fix it.
 */
export async function settleForeignNames(input: {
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
  placesOf: FindPlaces;
  resolver: ForeignResolver | undefined;
}): Promise<SettledForeignNames> {
  const { assets, invalid, state, harnesses, placesOf, resolver } = input;

  let localNames = { ...input.localNames };
  const skipped = new Set(input.skipped);
  const keptIn = new Map<string, readonly Harness[]>();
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

  const problemFor =
    ({ id, kind }: Pick<NamedAsset, "id" | "kind">): NameProblem =>
    (name) =>
      nameProblem(name, {
        kind,
        byBarnDog: barnDogInstalls(kind, name, id),
        in: placesOf,
      });

  /** The first of `names` the asset can install as. */
  const firstFree = async (names: readonly string[], problem: NameProblem) => {
    for (const name of names) {
      if (!(await problem(name))) {
        return name;
      }
    }

    return undefined;
  };

  for (const asset of candidates) {
    const { kind } = asset;
    const name = installedName(asset, localNames);
    const places = await placesOf(kind, name);
    if (!places.length) {
      continue;
    }

    const problem = problemFor(asset);

    // Settling BarnDog's own clashes drops an automatic rename once no other
    // asset of BarnDog's wants the name; the developer's copy still does.
    const saved = input.savedNames[asset.id];
    if (saved && saved !== name && !(await problem(saved))) {
      localNames = { ...localNames, [asset.id]: saved };
      continue;
    }

    const clash: ForeignClash = {
      kind,
      name,
      asset: { id: asset.id, name: asset.name, origin: asset.origin },
      harnesses,
      places,
      keptIn: worksIn(asset.id, places, harnesses, state),
      keys: places.map((place) =>
        nativeAssetKey({ harness: place.harness, kind, name }),
      ),
      rename: await firstFree(suggestedNames(asset), problem),
      nameProblem: problem,
    };

    const choice = await resolver?.(clash);
    if (typeof choice === "object" && !(await problem(choice.as))) {
      localNames = { ...localNames, [asset.id]: choice.as };
      continue;
    }

    // A rename that can't be done leaves BarnDog's copy out instead.
    if (typeof choice === "object" || choice === "skip-incoming") {
      skipped.add(asset.id);
      disabled.push(asset.id);
      continue;
    }

    if (clash.keptIn.length) {
      keptIn.set(asset.id, clash.keptIn);
    } else {
      skipped.add(asset.id);
    }

    if (!choice) {
      events.push({
        type: "foreign",
        kind,
        name,
        origin: originLabel(asset.origin),
        places,
        keptIn: clash.keptIn,
        keys: clash.keys,
        rename: clash.rename,
      });
    }
  }

  return {
    localNames,
    disabledAssetIds: disabled,
    skipped,
    keptIn,
    events,
  };
}
