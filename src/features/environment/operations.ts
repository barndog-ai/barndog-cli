import { localPath } from "../../platform.js";
import type { RuntimeContext } from "../../runtime.js";
import { z } from "zod";
import {
  readSettings,
  SetupRequiredError,
  type Settings,
} from "../../config/settings.js";
import { selectionState, withSelection } from "../../config/environment.js";
import {
  applySelectionAction,
  resolveAssets,
  ScopeNotSelectedError,
  subscribedAssetCount,
} from "../asset-selection/index.js";
import type {
  AssetCatalog,
  OverrideConflict,
  OverrideResolution,
  SelectionAction,
  SelectionDiagnostic,
} from "../asset-selection/types.js";
import type {
  AssetKind,
  Scope,
  SelectionMode,
  SelectionState,
  Subscription,
} from "../../config/selection.js";
import type { SyncEvent } from "./events.js";
import { environmentCatalog } from "../server/catalog.js";
import type { ApiScope } from "../server/origin.js";
import { matchesOrigin, scopes } from "../server/origin.js";
import { locked } from "./transaction.js";
import { installedNames, synchronize } from "./sync.js";
import { installedAssets } from "./unavailable.js";
import { readState } from "../../config/state.js";
import type { WorkspaceSource } from "../workspace/source.js";
import { openRepoSource } from "../workspace/workspace-source.js";
import {
  localOverlay,
  mergeLocalCatalog,
  withOverlay,
} from "../workspace/overlay.js";
import { CliError, friendlyMessage } from "../../errors.js";
import { inputFile } from "../../shared/files.js";
import { originLabel } from "../server/origin.js";
import { assetKinds } from "../asset-kinds/index.js";
import { only } from "../../shared/lookup.js";
import { splitOrigin } from "../../shared/patterns.js";

/** How to treat exclusions and disabled assets that a change would undo. */
export type Overrides = {
  /** One choice for every asset. */
  overrides?: "preserve" | "clear";
  /** Path of a JSON file with a choice per asset. */
  decisions?: string;
  /** What the interactive prompt decided. */
  resolution?: OverrideResolution;
};

/**
 * One asset by name (or ID), as commands address it. `origin` is needed only
 * when several origins publish that name.
 */
export type AssetTarget = { kind: AssetKind; name: string; origin?: string };

/** Picker selections, applied in one synchronization. */
export type AssetIds = { kind: AssetKind; ids: string[] };

export type AssetChange = "install" | "remove" | "enable" | "disable";

/**
 * An asset to install under another name, or with `reset`, under its published
 * name again.
 */
export type AssetRename = AssetTarget & {
  /** The new installed name. */
  as?: string;
  /** Drop the saved name and go back to the published one. */
  reset?: boolean;
};

/** A set to install or switch to, and which of its assets to take. */
export type SetSelection = { origin: string; mode?: SelectionMode } & Overrides;

/** Assets picked from one set, each recorded as an individual selection. */
export type SetAssets = { origin: string; assetIds: string[] };

export type SetChange = "remove" | "enable" | "disable";

export type SetTarget = { origin: string } & Overrides;

/**
 * A selection change that was saved and synced. `events` is what the sync did;
 * `state` is the new selection, when it changed.
 */
export type Applied = {
  status: "applied";
  events: SyncEvent[];
  state?: SelectionState;
};

/**
 * A change that would undo exclusions or disables the developer made, so
 * nothing was saved; ask, then retry with `overrides`, `decisions` or
 * `resolution`.
 */
type DecisionRequired = {
  status: "decision-required";
  conflicts: readonly OverrideConflict[];
};

export type SelectionOutcome = Applied | DecisionRequired;

/**
 * A subscription with how many assets its set offers in its mode; `null` when
 * the set can't be seen. Zero is an empty set: subscribing installs nothing now.
 */
export type ListedSubscription = Subscription & { assetCount: number | null };

/**
 * `sets list`: the scopes the developer can subscribe to (personal scopes
 * aside), current subscriptions, and problems such as a subscribed scope that
 * no longer exists.
 */
export type SetsList = {
  available: ApiScope[];
  subscriptions: readonly ListedSubscription[];
  diagnostics: readonly SelectionDiagnostic[];
};

/**
 * A set's assets and which of them the current selection already installs; what
 * the custom-install picker shows.
 */
export type SetPreview = {
  assets: AssetCatalog["assets"][number][];
  selectedAssetIds: string[];
};

const decisionsSchema = z.array(
  z
    .object({
      assetId: z.uuidv4(),
      choice: z.enum(["preserve", "clear"]),
    })
    .strict(),
);

/** A `--decisions` file: `[{"assetId":"<uuid>","choice":"preserve"}]`. */
async function readDecisions(file: string, runtime: RuntimeContext) {
  const text = (await inputFile(localPath(file, runtime))).toString("utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new CliError(`${file} isn't valid JSON.`, DECISIONS_FORMAT, {
      cause: error,
    });
  }

  const result = decisionsSchema.safeParse(value);
  if (!result.success) {
    throw new CliError(
      `${file} isn't a decisions file: ${friendlyMessage(result.error)}`,
      DECISIONS_FORMAT,
      { cause: result.error },
    );
  }

  return result.data;
}

/** What a `--decisions` file holds, as the fix for one that doesn't. */
const DECISIONS_FORMAT =
  'Write a list such as [{"assetId": "<uuid>", "choice": "preserve"}], with "preserve" or "clear" for each asset';

async function overrideResolution(
  options: Overrides,
  runtime: RuntimeContext,
): Promise<OverrideResolution | undefined> {
  if (options.decisions) {
    return {
      type: "per-asset",
      decisions: await readDecisions(options.decisions, runtime),
    };
  }

  return (
    options.resolution ??
    (options.overrides
      ? {
          type:
            options.overrides === "preserve"
              ? ("preserve-all" as const)
              : ("clear-all" as const),
        }
      : undefined)
  );
}

function assetChange(change: AssetChange, assetId: string): SelectionAction {
  switch (change) {
    case "install":
      return { type: "install-asset", assetId };
    case "remove":
      return { type: "remove-asset", assetId };
    case "enable":
    case "disable":
      return {
        type: "set-asset-enabled",
        assetId,
        enabled: change === "enable",
      };
  }
}

type Workspace = {
  runtime: RuntimeContext;
  settings: Settings;
  identity: { organizationId: string; developerId?: string };
  catalog: AssetCatalog;
  source?: WorkspaceSource;
  current: SelectionState;
  scopes: () => Promise<ApiScope[]>;
};

/** Cloud answers these through its API; repo workspaces answer them from files. */
async function workspaceAccess(settings: Settings, runtime: RuntimeContext) {
  const overlay = localOverlay(settings, runtime);
  const merge = (catalog: AssetCatalog) =>
    overlay ? mergeLocalCatalog(catalog, overlay) : catalog;

  // The kept folder's own scope, so its subscription shows and is named as `local`.
  const withLocalScope = async (list: ApiScope[]): Promise<ApiScope[]> => {
    if (!overlay) {
      return list;
    }

    const local = await overlay.model();

    return [
      ...list,
      ...local.scopes.filter((scope) => scope.id === local.organizationId),
    ];
  };

  const source = openRepoSource(settings, runtime);
  if (source) {
    const model = await source.model();

    return {
      identity: model,
      catalog: await merge(model.catalog),
      source: overlay ? withOverlay(source, overlay) : source,
      scopes: () => withLocalScope(model.scopes),
    };
  }

  const { connection: conn, catalog } = await environmentCatalog(runtime);

  return {
    identity: conn,
    catalog: await merge(catalog),
    scopes: async () => withLocalScope(await scopes(conn, runtime)),
  };
}

export async function readRequiredSettings(runtime: RuntimeContext) {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (!settings) {
    throw new SetupRequiredError();
  }

  return settings;
}

function withLockedWorkspace<T>(
  runtime: RuntimeContext,
  operation: (workspace: Workspace) => Promise<T>,
): Promise<T> {
  return locked(runtime, async () => {
    const settings = await readRequiredSettings(runtime);
    const access = await workspaceAccess(settings, runtime);

    return operation({
      ...access,
      runtime,
      settings,
      current: selectionState(settings),
    });
  });
}

async function syncSelection(
  workspace: Workspace,
  state: SelectionState,
  next: Settings = withSelection(workspace.settings, state),
): Promise<Applied> {
  return {
    status: "applied",
    events: await synchronize(undefined, workspace.runtime, next, {
      catalog: workspace.catalog,
      source: workspace.source,
    }),
    state,
  };
}

async function applyChange(
  workspace: Workspace,
  change: SelectionAction,
  overrides: Overrides,
  origin: string | undefined,
): Promise<SelectionOutcome> {
  const resolution = await overrideResolution(overrides, workspace.runtime);
  const result = (() => {
    try {
      return applySelectionAction(
        workspace.catalog,
        workspace.current,
        change,
        resolution,
      );
    } catch (error) {
      if (error instanceof ScopeNotSelectedError) {
        throw new CliError(
          `${origin} isn't in your sets yet.`,
          `barndog sets install ${origin}`,
          { cause: error },
        );
      }

      throw error;
    }
  })();

  if (result.status === "decision-required") {
    return result;
  }

  return syncSelection(workspace, result.state);
}

/**
 * The ID of an asset the catalog no longer lists, from its UUID or, while it's
 * still installed, its name.
 */
async function unlistedAssetId(
  { catalog, runtime }: Workspace,
  target: AssetTarget,
): Promise<string | undefined> {
  if (z.uuidv4().safeParse(target.name).success) {
    return target.name;
  }

  if (target.origin) {
    return undefined;
  }

  const listed = new Set(catalog.assets.map((asset) => asset.id));
  const installed = await installedAssets(await readState(runtime.home));

  return only(
    [...installed]
      .filter(
        ([id, asset]) =>
          asset.kind === target.kind &&
          asset.name === target.name &&
          !listed.has(id),
      )
      .map(([id]) => id),
  );
}

/**
 * The asset `target` names for `change`. Anything but install also accepts the
 * name or UUID of an asset that's no longer in the catalog, so it can still be
 * cleaned up.
 */
async function assetId(
  workspace: Workspace,
  target: AssetTarget,
  change: AssetChange | "rename",
): Promise<string> {
  const { settings, catalog, identity } = workspace;
  const command = `barndog ${assetKinds[target.kind].command} ${change}`;
  const localNames = settings.localNames ?? {};
  const named = catalog.assets.filter(
    (a) =>
      a.kind === target.kind &&
      (a.id === target.name ||
        a.name === target.name ||
        localNames[a.id] === target.name),
  );

  const { origin } = target;
  const matches = origin
    ? named.filter((a) => matchesOrigin(a.origin, origin, identity))
    : named;

  const id =
    only(matches)?.id ??
    (matches.length || change === "install"
      ? undefined
      : await unlistedAssetId(workspace, target));

  const [first] = matches;
  if (!id && first && matches.length > 1) {
    throw new CliError(
      `${target.name} exists in several scopes: ${matches.map((a) => originLabel(a.origin)).join(", ")}. Choose one with --origin.`,
      `${command} ${target.name} --origin ${originLabel(first.origin)}${change === "rename" ? " --as <new-name>" : ""}`,
    );
  }

  if (!id) {
    throw new CliError(
      `No ${assetKinds[target.kind].one} named ${target.name}${target.origin ? ` in ${target.origin}` : ""} is available to you.`,
      `barndog ${assetKinds[target.kind].command} search ${target.name}`,
    );
  }

  return id;
}

/**
 * Enabling only clears a disable, so an asset that isn't selected would stay
 * off while the sync reports nothing changed.
 */
function requireSelected(
  workspace: Workspace,
  target: AssetTarget,
  id: string,
) {
  const { catalog, current } = workspace;
  const selected =
    current.disabledAssetIds.includes(id) ||
    resolveAssets(catalog, current).assets.some(({ asset }) => asset.id === id);

  if (!selected) {
    const origin = target.origin ? ` --origin ${target.origin}` : "";
    throw new CliError(
      `${target.name} isn't installed on this machine.`,
      `barndog ${assetKinds[target.kind].command} install ${target.name}${origin}`,
    );
  }
}

/**
 * Installs, removes, enables or disables one asset, then syncs. Removing an
 * asset a subscribed set still supplies also excludes it. Takes the sync lock.
 */
export function changeAsset(
  change: AssetChange,
  target: AssetTarget & Overrides,
  runtime: RuntimeContext,
): Promise<SelectionOutcome> {
  return withLockedWorkspace(runtime, async (workspace) => {
    const id = await assetId(workspace, target, change);
    if (change === "enable") {
      requireSelected(workspace, target, id);
    }

    return applyChange(
      workspace,
      assetChange(change, id),
      target,
      target.origin,
    );
  });
}

export function changeAssets(
  change: AssetChange,
  target: AssetIds & Overrides,
  runtime: RuntimeContext,
): Promise<SelectionOutcome> {
  return withLockedWorkspace(runtime, async (workspace) => {
    if (!target.ids.length) {
      return { status: "applied", events: [] };
    }

    const resolution = await overrideResolution(target, workspace.runtime);
    let state = workspace.current;
    for (const id of target.ids) {
      const result = applySelectionAction(
        workspace.catalog,
        state,
        assetChange(change, id),
        resolution,
      );

      if (result.status === "decision-required") {
        return result;
      }

      state = result.state;
    }

    return syncSelection(workspace, state);
  });
}

/** `reset`, or `as` set to the published name, drops the local name. */
export async function renameAsset(
  target: AssetRename,
  runtime: RuntimeContext,
): Promise<Applied> {
  if (!target.reset && target.as === undefined) {
    const { command } = assetKinds[target.kind];

    throw new CliError(
      `Say what to rename ${target.name} to.`,
      `barndog ${command} rename ${target.name} --as <new-name>, or --reset for its published name`,
    );
  }

  return withLockedWorkspace(runtime, async (workspace) => {
    const { settings, catalog, current } = workspace;
    const id = await assetId(workspace, target, "rename");
    const asset = catalog.assets.find((a) => a.id === id);
    const names = {
      ...(settings.localNames ?? {}),
    };

    if (target.reset || target.as === asset?.name) {
      delete names[id];
    } else {
      const name = target.as ?? "";
      if (!assetKinds[target.kind].validName(name)) {
        throw new CliError(`${assetKinds[target.kind].nameRule}.`);
      }

      const held = await installedNames(runtime);
      const taken = catalog.assets.find(
        (a) =>
          a.id !== id &&
          a.kind === target.kind &&
          ((names[a.id] ?? a.name) === name || held(a.id) === name) &&
          resolveAssets(catalog, current).assets.some(
            (entry) => entry.asset.id === a.id && entry.enabled,
          ),
      );

      if (taken) {
        throw new CliError(
          `${name} is already used by ${originLabel(taken.origin)}.`,
        );
      }

      names[id] = name;
    }

    const next: Settings = withSelection(settings, current);
    if (Object.keys(names).length) {
      next.localNames = names;
    } else {
      delete next.localNames;
    }

    return syncSelection(workspace, current, next);
  });
}

export function listSets(runtime: RuntimeContext): Promise<SetsList> {
  return withLockedWorkspace(runtime, async ({ scopes, current, catalog }) => ({
    available: (await scopes()).filter((s) => s.type !== "dev"),
    subscriptions: current.subscriptions.map((subscription) => ({
      ...subscription,
      assetCount: subscribedAssetCount(catalog, subscription),
    })),
    diagnostics: resolveAssets(catalog, current).diagnostics,
  }));
}

/** Removal also accepts the UUID of a scope you can no longer see, such as `team/<uuid>`. */
async function findScope(
  workspace: Workspace,
  selector: string,
  { forRemoval = false } = {},
): Promise<Scope> {
  const matches = (await workspace.scopes()).filter(
    (s) => s.type !== "dev" && matchesOrigin(s, selector, workspace.identity),
  );

  const [match] = matches;
  if (matches.length === 1 && match && match.type !== "dev") {
    return { type: match.type, id: match.id };
  }

  const { type, value: id } = splitOrigin(selector);
  if (
    !forRemoval ||
    (type !== "org" && type !== "team" && type !== "repo") ||
    id === undefined ||
    !z.uuidv4().safeParse(id).success
  ) {
    throw new CliError(
      `No scope named ${selector} is available to you. To remove an unavailable subscription, pass its UUID, such as team/<uuid>.`,
      "barndog sets list",
    );
  }

  return { type, id };
}

function scopeAssets(workspace: Workspace, scope: Scope) {
  const distribution = workspace.catalog.distributions.find(
    (d) => d.scope.type === scope.type && d.scope.id === scope.id,
  );

  if (!distribution) {
    throw new Error("Scope distribution unavailable");
  }

  return workspace.catalog.assets.filter((asset) =>
    distribution.assets.some((entry) => entry.assetId === asset.id),
  );
}

export function previewSet(
  origin: string,
  runtime: RuntimeContext,
): Promise<SetPreview> {
  return withLockedWorkspace(runtime, async (workspace) => ({
    assets: scopeAssets(workspace, await findScope(workspace, origin)),
    selectedAssetIds: resolveAssets(
      workspace.catalog,
      workspace.current,
    ).assets.map((entry) => entry.asset.id),
  }));
}

/**
 * Subscribes to a set in recommended, optional or all mode, then syncs. Returns
 * a decision-required outcome when existing overrides need an explicit choice.
 */
export function installSet(
  options: SetSelection,
  runtime: RuntimeContext,
): Promise<SelectionOutcome> {
  return withLockedWorkspace(runtime, async (workspace) =>
    applyChange(
      workspace,
      {
        type: "install-scope",
        scope: await findScope(workspace, options.origin),
        mode: options.mode ?? "recommended",
      },
      options,
      options.origin,
    ),
  );
}

/**
 * Selects some of a scope's assets individually instead of subscribing, so the
 * selection doesn't follow later additions to the scope.
 */
export function installSetAssets(
  options: SetAssets,
  runtime: RuntimeContext,
): Promise<Applied> {
  return withLockedWorkspace(runtime, async (workspace) => {
    const scope = await findScope(workspace, options.origin);
    const available = scopeAssets(workspace, scope);
    const ids = z.array(z.uuidv4()).parse(options.assetIds);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (repeated.length) {
      throw new CliError(
        `Each asset can be chosen once, but ${[...new Set(repeated)].join(", ")} is listed more than once.`,
      );
    }

    const outside = ids.filter(
      (id) => !available.some((asset) => asset.id === id),
    );

    if (outside.length) {
      throw new CliError(
        `${outside.join(", ")} isn't one of ${options.origin}'s assets.`,
        `barndog sets show ${options.origin}`,
      );
    }

    if (!ids.length) {
      return { status: "applied", events: [] };
    }

    let state: SelectionState = {
      ...workspace.current,
      subscriptions: workspace.current.subscriptions.filter(
        (s) => s.scope.type !== scope.type || s.scope.id !== scope.id,
      ),
    };

    for (const assetId of ids) {
      const result = applySelectionAction(workspace.catalog, state, {
        type: "install-asset",
        assetId,
      });

      if (result.status !== "applied") {
        throw new Error(
          "Installing a set's assets one by one asked for a decision",
        );
      }

      state = result.state;
    }

    return syncSelection(workspace, state);
  });
}

/**
 * Removes, enables or disables a subscription, then syncs. A removed set's
 * assets go unless something else selects them.
 */
export function changeSet(
  change: SetChange,
  options: SetTarget,
  runtime: RuntimeContext,
): Promise<SelectionOutcome> {
  return withLockedWorkspace(runtime, async (workspace) => {
    const scope = await findScope(workspace, options.origin, {
      forRemoval: change === "remove",
    });

    return applyChange(
      workspace,
      change === "remove"
        ? { type: "remove-scope", scope }
        : { type: "set-scope-enabled", scope, enabled: change === "enable" },
      options,
      options.origin,
    );
  });
}

/** Replaces the subscriptions of the same type (team or repository). */
export function switchSet(
  options: SetSelection,
  runtime: RuntimeContext,
): Promise<SelectionOutcome> {
  return withLockedWorkspace(runtime, async (workspace) => {
    const scope = await findScope(workspace, options.origin);
    if (scope.type !== "team" && scope.type !== "repo") {
      throw new CliError(
        "Switch between teams or repositories, such as team/engineering or repo/web-app.",
      );
    }

    return applyChange(
      workspace,
      {
        type: "switch-scope",
        scope: { type: scope.type, id: scope.id },
        mode: options.mode ?? "recommended",
      },
      options,
      options.origin,
    );
  });
}

/** Whether coding tools are told at session start which knowledge documents exist. */
export function setKnowledge(
  enabled: boolean,
  runtime: RuntimeContext,
): Promise<Applied> {
  return locked(runtime, async () => {
    const settings = await readRequiredSettings(runtime);
    if (
      !settings.connection &&
      !settings.gitWorkspace &&
      !settings.localWorkspace
    ) {
      throw new CliError("Set up a workspace first.", "barndog init");
    }

    return {
      status: "applied",
      events: await synchronize(undefined, runtime, {
        ...settings,
        knowledge: enabled,
      }),
    };
  });
}
