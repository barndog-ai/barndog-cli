import { basename } from "node:path";
import type { RuntimeContext } from "../../runtime.js";
import {
  mcpSchema,
  knowledgeDocumentSchema,
  knowledgeIndexSchema,
} from "@barndog-ai/api-contract";

import { selectionState, withSelection } from "../../config/environment.js";
import {
  readSettings,
  saveSettings,
  SetupRequiredError,
  type Connection,
  type KnowledgeChoices,
  type Settings,
} from "../../config/settings.js";
import { CliError, serverProblemCode } from "../../errors.js";
import type { z } from "zod";
import type { AssetReference } from "../asset-selection/types.js";
import type { SelectionState, PackageKind } from "../../config/selection.js";
import { normalizeServer, apiClient } from "../auth/transport.js";
import { packageApi } from "../collaboration/api.js";
import { archive } from "../collaboration/workspace.js";
import {
  encodeFiles,
  type PackageUpload,
} from "../collaboration/workspace-store.js";
import { ownerLabel, scopes } from "../server/owner.js";
import { environmentCatalog } from "../server/catalog.js";
import type { ApiScope } from "../server/owner.js";
import { parsed } from "../server/client.js";
import { synchronize } from "../environment/sync.js";
import {
  keptValues,
  updateKeptValues,
  withMovedServers,
} from "../environment/kept-values.js";
import { locked } from "../environment/transaction.js";
import { openRepoSource } from "../workspace/workspace-source.js";
import { configuredServer, connectionContext } from "../auth/session.js";
import type {
  RepoAsset,
  RepoKnowledge,
  RepoScope,
  WorkspaceModel,
} from "../workspace/format.js";
import { localOverlay } from "../workspace/overlay.js";
import { allPages, PAGE_SIZE } from "../server/pages.js";
import { defined } from "../../shared/lookup.js";

/**
 * What `migrate` does with one asset or knowledge document: publish it, leave
 * it (`exists` in Cloud already), or stop because it is invalid, its scope
 * doesn't exist in Cloud yet, or the developer can't publish there.
 */
export type MigrationRow = {
  kind: string;
  name: string;
  owner: string;
  action: "publish" | "exists" | "invalid" | "missing-scope" | "forbidden";
  detail?: string;
};

/** Rows that stop the whole migration before anything is published. */
const blocking: readonly MigrationRow["action"][] = [
  "invalid",
  "missing-scope",
  "forbidden",
];

const forbidden = (owner: string) =>
  `You can't publish to ${owner}; someone who can must run the migration`;

export type PublishableAsset = Pick<
  RepoAsset,
  "id" | "kind" | "name" | "publishedVersion" | "entries" | "definition"
>;

const sameScope = (cloud: ApiScope, local: RepoScope) =>
  cloud.type === local.type &&
  (local.type === "org" || cloud.slug === local.slug);

/**
 * Publishes a Skill or Hook to a Cloud scope by proposing it and merging the
 * proposal at once. The retry key comes from the asset and version, so re-
 * running after a failure repeats the upload instead of duplicating it.
 */
export async function publishPackage(
  asset: PublishableAsset & { kind: PackageKind },
  scope: ApiScope,
  conn: Connection,
  runtime: RuntimeContext,
) {
  const api = packageApi(asset.kind, conn, runtime);
  const files = encodeFiles(asset.entries);
  const metadata: PackageUpload = {
    name: asset.name,
    owner: { type: scope.type, id: scope.id },
    baseVersionId: null,
    title: `Migrate ${asset.name} from Git`,
    // Stable per content, so re-running after a failure repeats rather than duplicates.
    idempotencyKey: `migrate-${asset.id}-${asset.publishedVersion}-${scope.id}-${asset.name}`,
  };

  const change = await api.submit(metadata, await archive(files, runtime));

  await api.merge(change.id, { expectedRevision: change.submittedRevision });
}

/**
 * Publishes an MCP configuration to a Cloud scope, with a retry key from the
 * asset and version.
 */
export const publishMcp = (
  asset: PublishableAsset,
  scope: ApiScope,
  conn: Connection,
  runtime: RuntimeContext,
) => {
  return parsed(
    mcpSchema,
    apiClient(conn.server, runtime).POST("/v1/mcps", {
      body: {
        name: asset.name,
        owner: { type: scope.type, id: scope.id },
        definition: defined(
          asset.definition,
          `The MCP configuration ${asset.name} has no definition`,
        ),
        idempotencyKey: `migrate-${asset.id}-${asset.publishedVersion}-${scope.id}-${asset.name}`,
      },
    }),
  );
};

export const publishKnowledge = (
  doc: Pick<RepoKnowledge, "id" | "version" | "content">,
  scope: Pick<ApiScope, "type" | "id">,
  conn: Connection,
  runtime: RuntimeContext,
) => {
  return parsed(
    knowledgeDocumentSchema,
    apiClient(conn.server, runtime).POST("/v1/knowledge/publish", {
      body: {
        owner: { type: scope.type, id: scope.id },
        baseVersionId: null,
        content: doc.content,
        idempotencyKey: `migrate-${doc.id}-${doc.version}-${scope.id}-${doc.content.name}`,
      },
    }),
  );
};

/** Git scopes matched to the Cloud scopes with the same type and slug. */
type ScopePairs = { local: RepoScope; cloud: ApiScope }[];

/** The ID Cloud gave a Git workspace asset, matched by kind, name and scope. */
type CloudId = (gitId: string) => string | undefined;

function cloudIds(
  scopes: ScopePairs,
  assets: readonly RepoAsset[],
  target: readonly AssetReference[],
): CloudId {
  return (id) => {
    const asset = assets.find((a) => a.id === id);
    const pair = asset && scopes.find((s) => s.local.id === asset.owner.id);

    return target.find(
      (t) =>
        t.kind === asset?.kind &&
        t.name === asset.name &&
        t.owner.type === pair?.cloud.type &&
        t.owner.id === pair.cloud.id,
    )?.id;
  };
}

/**
 * Moves local renames into `next`: each follows its asset to its Cloud ID, and
 * a kept local folder's assets keep theirs. A rename whose asset is in neither
 * is dropped, since nothing would carry that name.
 */
function carryNames(
  next: Settings,
  names: Readonly<Record<string, string>> = {},
  cloudId: CloudId,
  kept: WorkspaceModel | undefined,
) {
  const carried: Record<string, string> = Object.fromEntries(
    Object.entries(names).flatMap(([id, name]) => {
      if (kept?.assets.some((asset) => asset.id === id)) {
        return [[id, name]];
      }

      const translated = cloudId(id);

      return translated ? [[translated, name]] : [];
    }),
  );

  delete next.localNames;
  if (Object.keys(carried).length) {
    next.localNames = carried;
  }
}

/** Kept MCP values follow their servers to Cloud; a kept local folder's stay as they are. */
async function carryKeptValues(
  cloudId: CloudId,
  kept: WorkspaceModel | undefined,
  runtime: RuntimeContext,
) {
  const { servers } = await keptValues(runtime);
  const moves = Object.keys(servers).flatMap((from) => {
    const to = kept?.assets.some((asset) => asset.id === from)
      ? undefined
      : cloudId(from);

    return to ? [{ from, to, copy: false }] : [];
  });

  if (moves.length) {
    await updateKeptValues(
      (secrets) => withMovedServers(secrets, moves),
      runtime,
    );
  }
}

/**
 * What happens to one asset, given the Cloud scope its Git scope matched (if
 * any) and the assets Cloud has already. One that exists needs no rights.
 */
function planAsset(
  asset: RepoAsset,
  cloud: ApiScope | undefined,
  existing: readonly AssetReference[],
): MigrationRow {
  const base = {
    kind: asset.kind,
    name: asset.name,
    owner: ownerLabel(asset.owner),
  };

  if (asset.invalid) {
    return { ...base, action: "invalid", detail: asset.invalid };
  }

  if (!cloud) {
    return {
      ...base,
      action: "missing-scope",
      detail: `Create ${base.owner} in the workspace first`,
    };
  }

  const exists = existing.some(
    (a) =>
      a.kind === asset.kind &&
      a.name === asset.name &&
      a.owner.type === cloud.type &&
      a.owner.id === cloud.id,
  );

  if (exists) {
    return { ...base, action: "exists" };
  }

  if (!cloud.canPublish) {
    return { ...base, action: "forbidden", detail: forbidden(base.owner) };
  }

  return { ...base, action: "publish" };
}

type CloudDocument = z.infer<typeof knowledgeIndexSchema>["documents"][number];

/** The published documents this developer can read. */
export const cloudDocuments = (
  conn: Connection,
  runtime: RuntimeContext,
): Promise<CloudDocument[]> =>
  allPages(async (cursor) => {
    const page = await parsed(
      knowledgeIndexSchema,
      apiClient(conn.server, runtime).GET("/v1/knowledge", {
        params: { query: { limit: PAGE_SIZE, cursor } },
      }),
    );

    return { items: page.documents, nextCursor: page.nextCursor };
  });

/** The published document of a Cloud scope that has a workspace document's name. */
const cloudDocument = (
  doc: RepoKnowledge,
  cloud: ApiScope,
  published: readonly CloudDocument[],
) =>
  published.find(
    ({ name, owner }) =>
      name === doc.content.name &&
      owner.type === cloud.type &&
      owner.id === cloud.id,
  );

/**
 * Each document keeps its owner: it is published to the Cloud scope its Git
 * scope matched, where one with its name counts as published. A broken document blocks the move like a
 * broken asset, so nothing is left behind.
 */
function planKnowledge(
  model: WorkspaceModel,
  existing: readonly CloudDocument[],
  scopes: ScopePairs,
): {
  rows: MigrationRow[];
  publish: { doc: RepoKnowledge; cloud: ApiScope }[];
} {
  const rows: MigrationRow[] = model.invalidKnowledge.map((broken) => {
    const scope = model.scopes.find((s) =>
      broken.path.startsWith(`${s.path}/`),
    );

    return {
      kind: "knowledge",
      name: basename(broken.path, ".md"),
      owner: scope ? ownerLabel(scope) : "org",
      action: "invalid",
      detail: `${broken.path}: ${broken.reason}`,
    };
  });

  const publish: { doc: RepoKnowledge; cloud: ApiScope }[] = [];
  for (const doc of model.knowledge) {
    const owner = ownerLabel(doc.owner);
    const base = { kind: "knowledge", name: doc.content.name, owner };
    const cloud = scopes.find((p) => p.local.id === doc.owner.id)?.cloud;
    if (!cloud) {
      rows.push({
        ...base,
        action: "missing-scope",
        detail: `Create ${owner} in the workspace first`,
      });
    } else if (cloudDocument(doc, cloud, existing)) {
      rows.push({ ...base, action: "exists" });
    } else if (!cloud.canPublish) {
      rows.push({ ...base, action: "forbidden", detail: forbidden(owner) });
    } else {
      rows.push({ ...base, action: "publish" });
      publish.push({ doc, cloud });
    }
  }

  return { rows, publish };
}

/**
 * Publishes a document the plan found no obstacle for. The plan knows only
 * published documents, so the name can still belong to one in review or
 * deleted.
 */
async function publishPlannedKnowledge(
  { doc, cloud }: { doc: RepoKnowledge; cloud: ApiScope },
  conn: Connection,
  runtime: RuntimeContext,
) {
  try {
    await publishKnowledge(doc, cloud, conn, runtime);
  } catch (error) {
    if (serverProblemCode(error) !== "KNOWLEDGE_NAME_EXISTS") {
      throw error;
    }

    throw new CliError(
      `${doc.path} can't be published: ${ownerLabel(cloud)} already has a document with its name, in review or deleted.`,
      "Rename the file in the workspace, then run barndog migrate again. What was published so far stays.",
      { cause: error },
    );
  }
}

/**
 * Carries the developer's own knowledge list over, because Cloud assigns new
 * IDs. A kept local folder's documents aren't part of the move.
 */
function translateKnowledge(
  choices: KnowledgeChoices,
  published: readonly CloudDocument[],
  {
    model,
    pairs,
    kept,
  }: {
    model: WorkspaceModel;
    pairs: ScopePairs;
    kept: WorkspaceModel | undefined;
  },
): KnowledgeChoices {
  const translated = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      if (kept?.knowledge.some((doc) => doc.id === id)) {
        return [id];
      }

      const doc = model.knowledge.find((d) => d.id === id);
      const cloud = pairs.find((p) => p.local.id === doc?.owner.id)?.cloud;

      return doc && cloud
        ? (cloudDocument(doc, cloud, published)?.id ?? [])
        : [];
    });

  return {
    installed: translated(choices.installed),
    removed: translated(choices.removed),
  };
}

/** Carries each choice over by scope and name, because cloud assigns new IDs. */
function translateSelection(
  state: SelectionState,
  scopes: ScopePairs,
  assetId: CloudId,
): SelectionState {
  const ids = (values: readonly string[]) =>
    values.flatMap((id) => assetId(id) ?? []);

  return {
    subscriptions: state.subscriptions.flatMap((subscription) => {
      const pair = scopes.find((s) => s.local.id === subscription.scope.id);

      return pair && pair.cloud.type !== "dev"
        ? [
            {
              ...subscription,
              scope: { type: pair.cloud.type, id: pair.cloud.id },
            },
          ]
        : [];
    }),
    individualAssetIds: ids(state.individualAssetIds),
    excludedAssetIds: ids(state.excludedAssetIds),
    disabledAssetIds: ids(state.disabledAssetIds),
  };
}

/** A kept local folder isn't part of the move, so its choices stay as they were. */
function keepLocalChoices(
  next: SelectionState,
  before: SelectionState,
  kept: WorkspaceModel | undefined,
): SelectionState {
  if (!kept) {
    return next;
  }

  const local = (ids: readonly string[]) =>
    ids.filter((id) => kept.assets.some((asset) => asset.id === id));

  return {
    subscriptions: [
      ...next.subscriptions,
      ...before.subscriptions.filter((s) => s.scope.id === kept.organizationId),
    ],
    individualAssetIds: [
      ...next.individualAssetIds,
      ...local(before.individualAssetIds),
    ],
    excludedAssetIds: [
      ...next.excludedAssetIds,
      ...local(before.excludedAssetIds),
    ],
    disabledAssetIds: [
      ...next.disabledAssetIds,
      ...local(before.disabledAssetIds),
    ],
  };
}

/**
 * Publishes current content to a cloud workspace; Git history stays in the
 * repo. The plan is always made first: `showPlan` sees it before anything is
 * published, and `confirm` is asked only when nothing blocks it.
 */
export type MigrateOptions = {
  /** Defaults to the server this machine last signed in to. */
  server?: string;
  dryRun?: boolean;
  showPlan?: (rows: readonly MigrationRow[]) => void;
  /** False publishes nothing and leaves this machine on Git. */
  confirm?: (rows: readonly MigrationRow[], server: string) => Promise<boolean>;
};

/**
 * What `migrate` found and, unless `dryRun`, did. `migrated` is true once the
 * machine switched to the server.
 */
export type MigrationReport = {
  server: string;
  dryRun: boolean;
  rows: MigrationRow[];
  migrated: boolean;
};

/** This machine's settings and the Git repo `migrate` moves, or why there is none. */
async function gitSource(runtime: RuntimeContext) {
  const settings = await readSettings(runtime.home);
  if (!settings) {
    throw new SetupRequiredError();
  }

  const source = openRepoSource(settings, runtime);
  if (
    !settings.gitWorkspace &&
    settings.localWorkspace &&
    !settings.connection
  ) {
    throw new CliError(
      "barndog migrate moves a team's Git repo. To bring local assets to cloud, switch first: they stay active, and you can then move them with barndog local move.",
      "barndog init --server <url>",
    );
  }

  if (!source) {
    throw new CliError(
      "This machine isn't using a Git repo, so there's nothing to migrate.",
    );
  }

  return { settings, source };
}

/** The server named with `--to`, else the one this machine last signed in to. */
async function migrationServer(
  server: string | undefined,
  runtime: RuntimeContext,
) {
  if (server) {
    return normalizeServer(server);
  }

  const signedIn = await configuredServer(runtime);
  if (!signedIn) {
    throw new CliError(
      "There's no server to migrate to: you aren't signed in, and --to doesn't name one.",
      "barndog login --server <url>",
    );
  }

  return signedIn;
}

/**
 * `migrate [--to <server>]`: publishes every asset and knowledge document of
 * the Git workspace to Cloud (by default the server signed in to), then
 * switches this machine's settings to the server, translating the selection to
 * Cloud IDs. Publishes nothing while any asset is invalid, lacks its scope in
 * Cloud or is in a scope the developer can't publish to. Publications aren't
 * atomic: if one fails, re-running continues, since published ones then show
 * as `exists` and retry keys stop duplicates. Takes the sync lock.
 */
export async function migrate(
  options: MigrateOptions,
  runtime: RuntimeContext,
): Promise<MigrationReport> {
  const { home } = runtime;

  return locked(runtime, async () => {
    const { settings, source } = await gitSource(runtime);
    const overlay = localOverlay(settings, runtime);
    const kept = overlay ? await overlay.model() : undefined;
    const model = await source.model();
    const server = await migrationServer(options.server, runtime);
    const conn = await connectionContext(server, runtime);
    const cloudScopes = await scopes(conn, runtime);

    const { catalog: existing } = await environmentCatalog(runtime, conn);
    const existingDocs = await cloudDocuments(conn, runtime);

    const pairs = model.scopes.flatMap((local) => {
      const cloud = cloudScopes.find((scope) => sameScope(scope, local));

      return cloud ? [{ local, cloud }] : [];
    });

    const rows: MigrationRow[] = [];
    const pending: (() => Promise<unknown>)[] = [];
    for (const asset of model.assets) {
      const pair = pairs.find((p) => p.local.id === asset.owner.id);
      const row = planAsset(asset, pair?.cloud, existing.assets);
      rows.push(row);
      if (pair && row.action === "publish") {
        pending.push(() =>
          asset.kind === "mcp"
            ? publishMcp(asset, pair.cloud, conn, runtime)
            : publishPackage(
                { ...asset, kind: asset.kind },
                pair.cloud,
                conn,
                runtime,
              ),
        );
      }
    }

    const knowledge = planKnowledge(model, existingDocs, pairs);
    rows.push(...knowledge.rows);
    for (const planned of knowledge.publish) {
      pending.push(() => publishPlannedKnowledge(planned, conn, runtime));
    }

    options.showPlan?.(rows);
    if (options.dryRun) {
      return { server, dryRun: true, rows, migrated: false };
    }

    const blocked = rows.filter((row) => blocking.includes(row.action));
    if (blocked.length) {
      throw new CliError(
        `Nothing was published. Fix these first:\n${blocked.map((row) => `  ${row.owner}/${row.name}: ${row.detail}`).join("\n")}`,
        // Re-run as it was run: without --to, it still finds the same server.
        options.server
          ? `barndog migrate --to ${server} --dry-run`
          : "barndog migrate --dry-run",
      );
    }

    if (options.confirm && !(await options.confirm(rows, server))) {
      return { server, dryRun: false, rows, migrated: false };
    }

    for (const publish of pending) {
      await publish();
    }

    const { catalog } = await environmentCatalog(runtime, conn);
    const cloudId = cloudIds(pairs, model.assets, catalog.assets);
    const next = withSelection(
      {
        ...settings,
        connection: conn,
        gitWorkspace: undefined,
      },
      keepLocalChoices(
        translateSelection(selectionState(settings), pairs, cloudId),
        selectionState(settings),
        kept,
      ),
    );

    delete next.gitWorkspace;
    carryNames(next, settings.localNames, cloudId, kept);
    if (settings.knowledgeDocuments) {
      next.knowledgeDocuments = translateKnowledge(
        settings.knowledgeDocuments,
        await cloudDocuments(conn, runtime),
        { model, pairs, kept },
      );
    }

    await saveSettings(next, home);
    await carryKeptValues(cloudId, kept, runtime);
    // Not the Cloud catalog fetched above: a kept local folder's assets are
    // selected too, and only the full source (Cloud plus that folder) has them.
    await synchronize(undefined, runtime, next);

    return { server, dryRun: false, rows, migrated: true };
  });
}
