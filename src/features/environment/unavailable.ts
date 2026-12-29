/**
 * Settles selected assets and sets the workspace no longer offers, so one of
 * them never holds up the rest of a sync. A deleted asset leaves the machine.
 * One the developer lost access to keeps the version already installed.
 */
import { basename } from "node:path";

import type {
  AssetKind,
  Scope,
  SelectionState,
} from "../../config/selection.js";
import type { State } from "../../config/state.js";
import type { NamedAsset, UnavailableEvent } from "./events.js";
import { resolveAssets } from "../asset-selection/index.js";
import type {
  AssetCatalog,
  AssetReference,
  Distribution,
  SelectionDiagnostic,
} from "../asset-selection/types.js";

/** Why a kept asset isn't updated. */
const LOST_ACCESS = "no longer shared with you";

type Installed = { kind: AssetKind; name: string; versionId: string };

/** Everything installed here, by asset ID, as the last sync recorded it. */
export function installedAssets(state: State): Map<string, Installed> {
  const assets = new Map<string, Installed>();

  for (const tree of state.installed) {
    assets.set(tree.id, {
      kind: tree.kind,
      name: basename(tree.path),
      versionId: tree.versionId,
    });
  }

  const records = new Map(
    (state.mcpServers ?? []).map((record) => [record.id, record]),
  );

  for (const entry of state.native) {
    if (entry.kind === "mcp") {
      const record = records.get(entry.id);
      assets.set(entry.id, {
        kind: "mcp",
        name: record?.name ?? entry.key,
        versionId: record?.versionId ?? "",
      });
    }
  }

  return assets;
}

const without = (ids: readonly string[], removed: Iterable<string>) => {
  const gone = new Set(removed);

  return ids.filter((id) => !gone.has(id));
};

export type AvailableSelection = {
  /** With an entry for each kept asset, so it still counts as selected. */
  catalog: AssetCatalog;
  /** Without deleted assets. */
  selection: SelectionState;
  /** Asset ID → why its installed copy isn't updated. */
  kept: Map<string, string>;
  events: UnavailableEvent[];
};

export function settleUnavailable(input: {
  catalog: AssetCatalog;
  selection: SelectionState;
  state: State;
  /**
   * Whether the workspace hides assets by access, as a server does. A
   * repository or folder shows everything, so what is missing was deleted.
   */
  hidesAssets: boolean;
}): AvailableSelection {
  const { catalog, selection, state, hidesAssets } = input;

  const { diagnostics } = resolveAssets(catalog, selection);
  const installed = installedAssets(state);
  const listed = new Set(catalog.assets.map((asset) => asset.id));
  const deletedIds = new Set(catalog.deletedAssetIds);
  const wasDeleted = (id: string) => !hidesAssets || deletedIds.has(id);

  const missing = missingIds(diagnostics);
  const scopes = missingScopes(diagnostics);

  // A set drops its deleted assets by itself, so only state shows they were here.
  const deleted = new Set([
    ...missing.filter(wasDeleted),
    ...[...installed.keys()].filter((id) => deletedIds.has(id)),
  ]);

  const lost = missing.filter((id) => !wasDeleted(id));

  // State doesn't record which set installed an asset, so when a set is gone,
  // everything the catalog no longer lists may have come from it.
  const fromLostSets = scopes.length
    ? [...installed.keys()].filter(
        (id) => !listed.has(id) && !wasDeleted(id) && !lost.includes(id),
      )
    : [];

  const kept = [...lost, ...fromLostSets].flatMap((id): AssetReference[] => {
    const asset = installed.get(id);

    return asset
      ? [
          {
            id,
            kind: asset.kind,
            name: asset.name,
            // Its owner is no longer visible; only a name clash would show this.
            origin: { type: "dev", id },
            publishedVersion: asset.versionId,
          },
        ]
      : [];
  });

  const named = (id: string): NamedAsset | undefined => {
    const asset = installed.get(id);

    return asset && { id, kind: asset.kind, name: asset.name };
  };

  return {
    catalog: {
      ...catalog,
      assets: [...catalog.assets, ...kept],
      distributions: [
        ...catalog.distributions,
        ...scopes.map((scope) => keptSet(scope, fromLostSets, selection)),
      ],
    },
    // One that was never installed stays selected, so it installs if access returns.
    selection: {
      ...selection,
      individualAssetIds: without(selection.individualAssetIds, deleted),
      excludedAssetIds: without(selection.excludedAssetIds, deleted),
      disabledAssetIds: without(selection.disabledAssetIds, deleted),
    },
    kept: new Map(kept.map((asset) => [asset.id, LOST_ACCESS])),
    events: [
      ...[...deleted].map((id): UnavailableEvent => {
        const asset = named(id);

        return asset
          ? { type: "deleted", asset }
          : { type: "not-installed", id, deleted: true };
      }),
      ...lost.flatMap((id): UnavailableEvent[] => {
        const asset = named(id);
        if (asset) {
          return [{ type: "lost-access", asset }];
        }

        // Turned off here on purpose, so its absence is no news.
        return selection.disabledAssetIds.includes(id)
          ? []
          : [{ type: "not-installed", id, deleted: false }];
      }),
      ...scopes.map((scope): UnavailableEvent => ({
        type: "lost-set",
        scope: { type: scope.type, id: scope.id },
        assets: fromLostSets.flatMap((id) => named(id) ?? []),
      })),
    ],
  };
}

const missingIds = (diagnostics: readonly SelectionDiagnostic[]) =>
  diagnostics.flatMap((entry) =>
    entry.type === "missing-asset" ? [entry.assetId] : [],
  );

const missingScopes = (diagnostics: readonly SelectionDiagnostic[]) =>
  diagnostics.flatMap((entry) =>
    entry.type === "missing-scope" ? [entry.scope] : [],
  );

/** Stands in for a set that is gone, offering what stays installed in the subscribed mode. */
function keptSet(
  scope: Scope,
  assetIds: readonly string[],
  selection: SelectionState,
): Distribution {
  const subscribed = selection.subscriptions.find(
    (entry) => entry.scope.type === scope.type && entry.scope.id === scope.id,
  );

  const mode = subscribed?.mode === "optional" ? "optional" : "recommended";

  return { scope, assets: assetIds.map((assetId) => ({ assetId, mode })) };
}
