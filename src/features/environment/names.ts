import { slugify } from "../../shared/patterns.js";
import { assetKinds } from "../asset-kinds/index.js";
import type { AssetKind } from "../../config/selection.js";
import { adapters } from "../../harnesses/registry.js";
import type { Harness } from "../../harnesses/types.js";
import { originLabel } from "../server/origin.js";

/** Eight ID characters distinguish hooks with the same display name. */
const HOOK_ID_SUFFIX_LENGTH = 8;

/** Unknown origins sort after all explicitly ranked origins. */
const UNKNOWN_ORIGIN_RANK = 9;

/** Allow repeated scope and ID disambiguation before declaring a collision. */
const NAME_RESOLUTION_PASSES_PER_ASSET = 4;

/** Kinds whose installed name is a shared native namespace (Skill folders, MCP server keys). */
export type NamedKind = "skill" | "mcp";

/**
 * An asset competing for an installed name. Clashes are resolved separately for
 * each asset kind, so a Skill and an MCP server may share a name.
 */
export type NamedAsset = {
  id: string;
  kind: NamedKind;
  name: string;
  origin: {
    type: string;
    slug?: string;
    id?: string;
    localOnly?: boolean;
    notShared?: boolean;
  };
  /** Currently owns its installed name on this machine. */
  installed: boolean;
  /** Local folder Skills are linked directly and keep their own name. */
  renamable?: boolean;
};

/** Why an asset can't install as `name`, as a sentence; undefined when it can. */
export type NameProblem = (name: string) => Promise<string | undefined>;

/** Two assets competing for an installed name, with a suggested rename for each. */
export type Clash = {
  kind: NamedKind;
  name: string;
  installed: NamedAsset;
  incoming: NamedAsset;
  installedRename: string;
  incomingRename: string;
  nameProblem: NameProblem;
};

/** A clash nobody was asked about. */
type UndecidedClash = Omit<Clash, "nameProblem">;

/** Installing one side of a clash under another name. */
export type Rename<Side extends string> = { rename: Side; as: string };

/**
 * How the developer settles a clash: rename either asset, skip the newcomer, or
 * replace the installed one. Skip and replace are saved as disables.
 */
export type ClashChoice =
  Rename<"incoming" | "installed"> | "skip-incoming" | "replace-installed";

/**
 * Callback for deciding a name clash. Without a resolver, or when it leaves the
 * clash undecided (undefined), the newcomer is skipped for the current run.
 */
export type ClashResolver = (clash: Clash) => Promise<ClashChoice | undefined>;

const rank: Record<string, number> = {
  local: 0,
  dev: 1,
  repo: 2,
  team: 3,
  org: 4,
};

type Prefixable = Pick<NamedAsset, "name" | "origin"> & { kind: AssetKind };

// An MCP server keeps its own spelling, such as my_server; only the prefix is a slug.
const withPrefix = (prefix: string, { kind, name }: Prefixable) =>
  kind === "mcp" ? `${slugify(prefix)}-${name}` : slugify(`${prefix}-${name}`);

/** Where an asset comes from, then its name: org-review, local-review, team-web-review. */
export const prefixedName = (asset: Prefixable) =>
  withPrefix(originLabel(asset.origin), asset);

/**
 * `<origin-type>-<origin-slug>-<name>`, e.g. org-acme-review. Hook folders keep
 * this form, because moving one makes coding tools ask to trust the Hook again.
 * Automatic renames had it too, and `config.yaml` may still hold some.
 */
const scopedName = (asset: Prefixable) =>
  withPrefix(
    `${asset.origin.type}-${asset.origin.slug ?? asset.origin.id ?? ""}`,
    asset,
  );

/** Names to suggest for an asset that can't have its own, best first. */
export const suggestedNames = (asset: Prefixable) => [
  prefixedName(asset),
  scopedName(asset),
];

/**
 * The name an asset installs under: its saved rename from `localNames`, else
 * its published name.
 */
export const installedName = (
  asset: Pick<NamedAsset, "id" | "name">,
  localNames: Record<string, string>,
) => localNames[asset.id] ?? asset.name;

/** A folder name with a trailing copy number, `review-1a2b-2`; group 1 is the rest. */
const COPY_NUMBER = /^(.*)-\d+$/;

/**
 * `review-1a2b-2` → `review-1a2b`; undefined when there is no copy number.
 *
 * @internal Exported for its table test in `src/tests/patterns.test.ts`.
 */
export const withoutCopyNumber = (folder: string) =>
  COPY_NUMBER.exec(folder)?.[1];

/** A Hook that needs an installed folder. */
export type HookPlacement = {
  id: string;
  name: string;
  origin: NamedAsset["origin"];
  /** A folder that must not move, such as an invalid Hook left in place. */
  kept?: string;
  /** Where this Hook is installed today. */
  current?: string;
};

/**
 * Origin prefixes are ambiguous: team a's b-c and team a-b's c read the same. Each
 * Hook gets its own folder: kept and already-installed folders stay put, a name only
 * one Hook wants stays plain, and the rest take an ID suffix.
 */
export function hookFolders(
  hooks: readonly HookPlacement[],
  localNames: Record<string, string>,
) {
  const folders = new Map<string, string>();
  const used = new Set<string>();
  const claim = (hook: HookPlacement, folder: string) => {
    folders.set(hook.id, folder);
    used.add(folder);
  };

  const plain = (hook: HookPlacement) =>
    localNames[hook.id] ?? scopedName({ ...hook, kind: "hook" });

  // Asset IDs are UUIDs, so dropping the dashes leaves their hex digits.
  const idText = (hook: HookPlacement) =>
    hook.id.replaceAll("-", "").toLowerCase();

  const suffixed = (hook: HookPlacement) =>
    `${plain(hook)}-${idText(hook).slice(0, HOOK_ID_SUFFIX_LENGTH)}`;

  const whole = (hook: HookPlacement) => `${plain(hook)}-${idText(hook)}`;
  const ordered = [...hooks].sort((a, b) => a.id.localeCompare(b.id));
  const open = () => ordered.filter((hook) => !folders.has(hook.id));
  for (const hook of ordered) {
    if (hook.kept) {
      claim(hook, hook.kept);
    }
  }

  for (const hook of open()) {
    if (
      hook.current &&
      !used.has(hook.current) &&
      (hook.current === plain(hook) ||
        hook.current === suffixed(hook) ||
        hook.current === whole(hook) ||
        withoutCopyNumber(hook.current) === whole(hook))
    ) {
      claim(hook, hook.current);
    }
  }

  const wanting = open().map(plain);
  for (const hook of open()) {
    if (
      !used.has(plain(hook)) &&
      wanting.filter((folder) => folder === plain(hook)).length === 1
    ) {
      claim(hook, plain(hook));
    }
  }

  for (const hook of open()) {
    let folder = used.has(suffixed(hook)) ? whole(hook) : suffixed(hook);
    for (let n = 2; used.has(folder); n++) {
      folder = `${whole(hook)}-${n}`;
    }

    claim(hook, folder);
  }

  return folders;
}

/** Drops automatic renames whose plain name is free again; explicit names stay. */
function restoreNames(
  assets: readonly NamedAsset[],
  localNames: Record<string, string>,
): Record<string, string> {
  const next = { ...localNames };
  for (const asset of assets) {
    const name = next[asset.id];
    if (
      asset.renamable === false ||
      !name ||
      !suggestedNames(asset).includes(name)
    ) {
      continue;
    }

    const taken = assets.some(
      (other) =>
        other.id !== asset.id &&
        other.kind === asset.kind &&
        installedName(other, next) === asset.name,
    );

    if (!taken) {
      delete next[asset.id];
    }
  }

  return next;
}

/** The first clash in a stable order; the asset already installed (or most specific scope) keeps the name. */
function findClash(
  assets: readonly NamedAsset[],
  localNames: Record<string, string>,
): UndecidedClash | undefined {
  const groups = new Map<string, NamedAsset[]>();
  for (const asset of assets) {
    const key = `${asset.kind}\0${installedName(asset, localNames)}`;
    groups.set(key, [...(groups.get(key) ?? []), asset]);
  }

  const suggestion = (asset: NamedAsset) =>
    suggestedNames(asset).find(
      (name) => !groups.has(`${asset.kind}\0${name}`),
    ) ?? prefixedName(asset);

  for (const [, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const [installed, incoming] = [...group].sort(
      (a, b) =>
        Number(b.installed) - Number(a.installed) ||
        (rank[a.origin.type] ?? UNKNOWN_ORIGIN_RANK) -
          (rank[b.origin.type] ?? UNKNOWN_ORIGIN_RANK) ||
        a.id.localeCompare(b.id),
    );

    if (!installed || !incoming) {
      continue;
    }

    return {
      kind: installed.kind,
      name: installedName(installed, localNames),
      installed,
      incoming,
      installedRename: suggestion(installed),
      incomingRename: suggestion(incoming),
    };
  }

  return undefined;
}

/** The coding tools that have something of the developer's own under a name. */
export type TakenIn = (
  kind: NamedKind,
  name: string,
) => Promise<readonly { harness: Harness }[]>;

/** Checks a new name against the kind's rule, BarnDog's assets and the developer's own. */
export async function nameProblem(
  name: string,
  taken: { kind: NamedKind; byBarnDog: boolean; in: TakenIn },
): Promise<string | undefined> {
  const { a, nameRule, validName } = assetKinds[taken.kind];
  if (!validName(name)) {
    return `${nameRule}.`;
  }

  if (taken.byBarnDog) {
    return `BarnDog already installs ${a} named ${name}.`;
  }

  const places = await taken.in(taken.kind, name);

  return places.length
    ? `You already have ${a} named ${name} in ${places.map(({ harness }) => adapters[harness].name).join(", ")}.`
    : undefined;
}

/**
 * The renames and disables to save after settling clashes, and the clashes
 * skipped for this run only.
 */
export type ClashOutcome = {
  localNames: Record<string, string>;
  disabledAssetIds: string[];
  /** Skipped for this run only; nothing was persisted. */
  skipped: UndecidedClash[];
};

/**
 * Resolves every clash. Each decision a resolver makes is persisted; without
 * one, the installed asset keeps its name and the newcomer is skipped for this
 * run.
 */
export async function resolveClashes(
  assets: readonly NamedAsset[],
  localNames: Record<string, string>,
  resolver?: ClashResolver,
  takenIn: TakenIn = () => Promise.resolve([]),
): Promise<ClashOutcome> {
  let names = restoreNames(assets, localNames);
  let active = [...assets];
  const disabled: string[] = [];
  const skipped: UndecidedClash[] = [];
  for (
    let guard = 0;
    guard <
    assets.length * NAME_RESOLUTION_PASSES_PER_ASSET +
      NAME_RESOLUTION_PASSES_PER_ASSET;
    guard++
  ) {
    const clash = findClash(active, names);
    if (!clash) {
      return { localNames: names, disabledAssetIds: disabled, skipped };
    }

    const problem: NameProblem = (name) =>
      nameProblem(name, {
        kind: clash.kind,
        byBarnDog: active.some(
          (other) =>
            other.kind === clash.kind && installedName(other, names) === name,
        ),
        in: takenIn,
      });

    const choice = await resolver?.({ ...clash, nameProblem: problem });
    if (typeof choice === "object") {
      const asset = clash[choice.rename];
      if (asset.renamable !== false && !(await problem(choice.as))) {
        names = { ...names, [asset.id]: choice.as };
        continue;
      }
    }

    // A rename that can't be done leaves the newcomer out instead.
    const removed =
      choice === "replace-installed" ? clash.installed : clash.incoming;

    active = active.filter((asset) => asset.id !== removed.id);
    if (choice) {
      disabled.push(removed.id);
    } else {
      skipped.push(clash);
    }
  }

  throw new Error("Installed names still clash after renaming");
}
