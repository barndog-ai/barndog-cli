import type { RuntimeContext } from "../../runtime.js";
import { mcpSchema } from "@barndog-ai/api-contract";
import { assetKinds } from "../asset-kinds/index.js";

import type { Connection } from "../../config/settings.js";
import type { AssetReference } from "../asset-selection/types.js";
import type { AssetKind } from "../../config/selection.js";
import { cacheKey, cachedPackage } from "./packages.js";
import {
  environmentCatalog,
  getAsset,
  type EnvironmentCatalog,
} from "../server/catalog.js";
import type { WorkspaceSource } from "./source.js";
import { CliError } from "../../errors.js";

type CatalogEntry = EnvironmentCatalog["assets"][number];

async function currentAsset(
  kind: AssetKind,
  reference: AssetReference,
  conn: Connection,
  runtime: RuntimeContext,
) {
  const data = await getAsset(kind, reference.id, conn, runtime);
  if (
    data.id !== reference.id ||
    data.version.id !== reference.publishedVersion ||
    data.name !== reference.name ||
    data.organizationId !== conn.organizationId
  ) {
    throw new CliError("The catalog changed while syncing.", "barndog sync");
  }

  return data;
}

/**
 * Adapts an authenticated cloud connection to lazy catalog, package-cache and
 * MCP reads for synchronization.
 *
 * Servers that include each asset's version and MCP definition in the catalog
 * need no further request per asset. Entries from older servers lack them, so
 * those assets are fetched one by one and checked against the catalog.
 */
export function cloudSource(
  conn: Connection,
  runtime: RuntimeContext,
): WorkspaceSource {
  const entries = new Map<string, CatalogEntry>();

  // The entry this reference was read from, if the reference still matches it.
  const entry = (reference: AssetReference) => {
    const found = entries.get(reference.id);

    return found?.publishedVersion === reference.publishedVersion &&
      found.name === reference.name
      ? found
      : undefined;
  };

  return {
    cacheKey: cacheKey(conn),
    journal: conn,
    catalog: async () => {
      const { catalog } = await environmentCatalog(runtime, conn);

      entries.clear();
      for (const asset of catalog.assets) {
        entries.set(asset.id, asset);
      }

      return catalog;
    },
    packageFolder: async (kind, reference) => {
      const listed = entry(reference);
      const commit = listed?.version?.commit;

      if (listed?.version && commit) {
        return cachedPackage(
          kind,
          {
            id: listed.id,
            name: listed.name,
            version: { commit, number: listed.version.number },
          },
          conn,
          runtime,
        );
      }

      const data = await currentAsset(kind, reference, conn, runtime);

      return cachedPackage(
        kind,
        assetKinds[kind].schema.parse(data),
        conn,
        runtime,
      );
    },
    mcpDefinition: async (reference) => {
      const definition = entry(reference)?.definition;

      if (definition) {
        return definition;
      }

      return mcpSchema.parse(
        await currentAsset("mcp", reference, conn, runtime),
      ).version.definition;
    },
    invalidAssets: () => Promise.resolve(new Map()),
    notices: () => [],
  };
}
