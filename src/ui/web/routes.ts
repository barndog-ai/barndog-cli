/**
 * One handler per `barndog ui` route. Each validates its body with the schema
 * in `api.ts` and calls the same operation the matching command calls, so the
 * browser and the terminal can't drift apart.
 */
import type { z } from "zod";
import type { RuntimeContext } from "../../runtime.js";
import { selectionState } from "../../config/environment.js";
import { readSettings, SetupRequiredError } from "../../config/settings.js";
import { assetKindList } from "../../features/asset-kinds/index.js";
import type { CatalogAsset } from "../../features/asset-kinds/index.js";
import type { AssetKind, PackageKind } from "../../config/selection.js";
import type { Harness, HookHarness } from "../../harnesses/types.js";
import type {
  Inventory,
  InventoryItem,
  InventoryOptions,
} from "../../features/inventory/index.js";
import type { AuthStatus } from "../../features/auth/session.js";
import type { SyncEvent } from "../../features/environment/events.js";
import type { SyncOptions } from "../../features/environment/sync.js";
import type {
  Applied,
  AssetChange,
  AssetIds,
  AssetRename,
  Overrides,
  SelectionOutcome,
  SetAssets,
  SetChange,
  SetPreview,
  SetSelection,
  SetsList,
  SetTarget,
} from "../../features/environment/operations.js";
import type {
  HarnessChange,
  HarnessesApplied,
  HarnessStatus,
} from "../../features/environment/harnesses.js";
import type { DoctorReport } from "../../features/doctor/check.js";
import type { PackageDetails } from "../../features/inventory/show.js";
import type { ShownMcp } from "../../features/mcps/index.js";
import type { Adaptation } from "../../features/hooks/adapt.js";
import type {
  HookTestOptions,
  HookTestResult,
} from "../../features/hooks/test.js";
import type { NativeScan } from "../../features/adoption/scan.js";
import type { AdoptionResult } from "../../features/adoption/adopt.js";
import type { AdoptionSummary } from "../../features/adoption/record.js";
import type {
  Restorable,
  RestoreResult,
  RestoreTarget,
} from "../../features/adoption/restorable.js";
import type {
  SetAsideResult,
  SetAsideTarget,
} from "../../features/adoption/set-aside.js";
import type { UndoResult, UndoTarget } from "../../features/adoption/undo.js";
import type {
  CheckedMcpServer,
  KeptValueChange,
  KeptVariable,
  ServerVariable,
} from "../../features/mcps/values.js";
import type { KeptChoice } from "../../features/mcps/import.js";
import type { KeptValue } from "../../features/secrets/index.js";
import type {
  ImportCheck,
  ImportUpdate,
  ImportUpdateOptions,
} from "../../features/imports/local.js";
import type {
  KnowledgeDocument,
  KnowledgeListing,
} from "../../features/knowledge/index.js";
import type { InvalidKnowledge } from "../../features/workspace/format.js";
import { assetListing } from "../assets.js";
import { clean, originLabel } from "../format.js";
import { describeError } from "../output.js";
import { addMcpJson, addPackages, previewAdd } from "./add.js";
import {
  inputs,
  type Api,
  type AppState,
  type RouteName,
  type WebAccount,
  type WebAsset,
  type WebKnowledge,
  type WebSetPreview,
  type WebSets,
  type WorkspaceMode,
} from "./api.js";

/**
 * The operations the routes call, with the signatures `CommandContext` gives
 * them, so `barndog ui` hands over the same members its commands use and tests
 * fake only these.
 */
export type WebOperations = {
  runtime: RuntimeContext;
  account: () => Promise<AuthStatus>;
  inventory: (options?: InventoryOptions) => Promise<Inventory>;
  searchCatalog: (kind: AssetKind) => Promise<CatalogAsset[]>;
  synchronize: (
    configPath?: string,
    options?: Pick<SyncOptions, "dryRun" | "refresh" | "prompt">,
  ) => Promise<SyncEvent[]>;
  changeAssets: (
    change: AssetChange,
    target: AssetIds & Overrides,
  ) => Promise<SelectionOutcome>;
  renameAsset: (target: AssetRename) => Promise<Applied>;
  showPackage: (
    kind: PackageKind,
    name: string,
    origin: string,
  ) => Promise<PackageDetails>;
  showMcp: (name: string, origin: string) => Promise<ShownMcp>;
  listSets: () => Promise<SetsList>;
  previewSet: (origin: string) => Promise<SetPreview>;
  installSet: (options: SetSelection) => Promise<SelectionOutcome>;
  installSetAssets: (options: SetAssets) => Promise<Applied>;
  changeSet: (
    change: SetChange,
    options: SetTarget,
  ) => Promise<SelectionOutcome>;
  setKnowledge: (enabled: boolean) => Promise<Applied>;
  listHarnesses: () => Promise<HarnessStatus[]>;
  changeHarnesses: (
    change: HarnessChange,
    harnesses: readonly Harness[],
  ) => Promise<HarnessesApplied>;
  doctor: () => Promise<DoctorReport>;
  scanNative: () => Promise<NativeScan>;
  adoptNative: (
    keys: readonly string[],
    keep: readonly KeptChoice[],
  ) => Promise<AdoptionResult>;
  listAdoptions: () => Promise<AdoptionSummary[]>;
  undoAdoption: (target: UndoTarget) => Promise<UndoResult>;
  setAside: (target: SetAsideTarget) => Promise<SetAsideResult>;
  listRestorable: () => Promise<Restorable[]>;
  restoreOriginal: (target: RestoreTarget) => Promise<RestoreResult>;
  checkedMcpServers: () => Promise<CheckedMcpServer[]>;
  listKeptValues: () => Promise<KeptVariable[]>;
  keepMcpValue: (
    target: ServerVariable,
    kept: KeptValue,
  ) => Promise<KeptValueChange>;
  forgetMcpValue: (target: ServerVariable) => Promise<KeptValueChange>;
  assignKeptValue: (target: ServerVariable) => Promise<KeptValueChange>;
  forgetUnassignedValue: (variable: string) => Promise<KeptValueChange>;
  adaptHook: (
    name: string,
    origin: string,
    targets?: readonly HookHarness[],
  ) => Promise<Adaptation>;
  testHook: (
    name: string,
    origin: string,
    options: HookTestOptions,
  ) => Promise<HookTestResult>;
  updateImported: (
    kind: "skill" | "hook",
    name: string | undefined,
    options: ImportUpdateOptions,
  ) => Promise<ImportUpdate[]>;
  checkImports: (kind: PackageKind) => Promise<ImportCheck[]>;
  knowledgeList: (always?: boolean) => Promise<KnowledgeListing[]>;
  knowledgeProblems: () => Promise<InvalidKnowledge[]>;
  knowledgeGet: (name: string) => Promise<KnowledgeDocument>;
};

/** Validates a body, then runs the operation behind one route. */
type Handler<K extends RouteName> = (
  body: unknown,
  ops: WebOperations,
) => Promise<Api[K]["output"]>;

function route<S extends z.ZodType, R>(
  schema: S,
  run: (input: z.infer<S>, ops: WebOperations) => Promise<R>,
) {
  // Async, so a body the schema refuses rejects like any other failure.
  return async (body: unknown, ops: WebOperations) =>
    run(schema.parse(body), ops);
}

function workspaceMode(settings: {
  connection?: unknown;
  gitWorkspace?: unknown;
}): WorkspaceMode {
  if (settings.connection) {
    return "cloud";
  }

  return settings.gitWorkspace ? "git" : "local";
}

/** Descriptions by asset ID, from every kind's catalog; a kind that fails is reported once. */
async function catalogs(ops: WebOperations) {
  const results = await Promise.allSettled(
    assetKindList.map((kind) => ops.searchCatalog(kind)),
  );

  const rows = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  );

  const failed = results.find((result) => result.status === "rejected");

  return {
    rows,
    problem: failed ? describeError(failed.reason) : null,
  };
}

/** States that say an asset is up to date, or will be after a sync. */
const settled: ReadonlySet<WebAsset["state"]> = new Set([
  "installed",
  "outdated",
  "pending",
]);

/**
 * An asset's state, where the inventory's own promises what no sync will do. An
 * asset no longer selected goes at the next sync, but one still chosen on its
 * own is there because the workspace no longer has it, and stays. One whose
 * files are invalid is neither up to date nor about to be; an MCP server's
 * state alone never tells, as nothing records which version is installed.
 */
function shownState(
  { id, state, invalid }: InventoryItem,
  chosen: ReadonlySet<string>,
): WebAsset["state"] {
  if (state === "removing" && chosen.has(id)) {
    return "unavailable";
  }

  return invalid && settled.has(state) ? "invalid" : state;
}

/** What is on this machine, installed first. */
function machineAssets(
  items: readonly InventoryItem[],
  individualAssetIds: readonly string[],
): Omit<WebAsset, "description">[] {
  const chosen = new Set(individualAssetIds);

  return assetListing(items, {}).map((item) => ({
    ...item,
    state: shownState(item, chosen),
  }));
}

/** Catalog assets not on this machine, by name: the UI lists them after installed and disabled ones. */
function availableAssets(
  items: readonly InventoryItem[],
  rows: readonly CatalogAsset[],
): Omit<WebAsset, "description">[] {
  const onMachine = new Set(items.map((item) => item.id));

  return rows
    .filter((row) => !onMachine.has(row.id))
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      name: clean(row.name),
      installedName: clean(row.name),
      origin: originLabel(row.origin),
      via: [],
      state: "available" as const,
      harnesses: [],
      paths: [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** What the app shows first: the workspace, tools, and every asset with its state. */
async function appState(ops: WebOperations): Promise<AppState> {
  const { runtime } = ops;

  const settings = await readSettings(runtime.home);
  if (!settings) {
    throw new SetupRequiredError();
  }

  const [inventory, catalog, harnesses] = await Promise.all([
    ops.inventory({ checkVariables: true, explainInvalid: true }),
    catalogs(ops),
    ops.listHarnesses(),
  ]);

  const descriptions = new Map(
    catalog.rows.map((row) => [row.id, row.version.description]),
  );

  const listed: Omit<WebAsset, "description">[] = [
    ...machineAssets(
      inventory.items,
      selectionState(settings).individualAssetIds,
    ),
    ...availableAssets(inventory.items, catalog.rows),
  ];

  const assets: WebAsset[] = listed.map((asset) => ({
    ...asset,
    description: descriptions.get(asset.id) ?? "",
  }));

  const mode = workspaceMode(settings);

  return {
    workspace: {
      mode,
      label: mode === "local" ? null : inventory.server,
      localFolder: settings.localWorkspace?.path ?? null,
    },
    home: runtime.home,
    harnesses,
    knowledge: inventory.knowledge,
    offline: inventory.offline,
    catalogProblem: catalog.problem,
    assets,
    moving: inventory.moving,
  };
}

/** The identity Settings shows, without the rest of the server's answer. */
async function webAccount(ops: WebOperations): Promise<WebAccount> {
  const { server, context } = await ops.account();
  const { organization, developer } = context;

  return {
    server,
    organization: { name: organization.name, slug: organization.slug },
    developer: {
      name: developer.name,
      slug: developer.slug,
      role: developer.role,
    },
  };
}

/** `sets list`, with the selector that names each set to the other set routes. */
async function webSets(ops: WebOperations): Promise<WebSets> {
  const { available, subscriptions, diagnostics } = await ops.listSets();

  return {
    available: available.map((scope) => ({
      ...scope,
      origin: originLabel(scope),
    })),
    subscriptions: subscriptions.map((subscription) => {
      const { type, id } = subscription.scope;
      const scope = available.find((s) => s.type === type && s.id === id);

      return {
        ...subscription,
        // A set the developer can no longer see is still named by its ID.
        origin: scope ? originLabel(scope) : `${type}/${id}`,
      };
    }),
    diagnostics,
  };
}

/** A set's assets without their files, which a Git or local workspace reads along with them. */
async function setPreview(
  origin: string,
  ops: WebOperations,
): Promise<WebSetPreview> {
  const { assets, selectedAssetIds } = await ops.previewSet(origin);

  return {
    assets: assets.map(({ id, kind, name }) => ({ id, kind, name })),
    selectedAssetIds,
  };
}

/** `knowledge list`, whose own check for unreadable files never hides the others. */
async function webKnowledge(ops: WebOperations): Promise<WebKnowledge> {
  // The check doesn't fetch, so it follows the list, which does.
  const documents = await ops.knowledgeList();
  const problems = await ops.knowledgeProblems().catch(() => []);

  return { documents, problems };
}

/**
 * Takes the latest version of each asset, then syncs, as only installed copies
 * reach the coding tools. One that fails leaves the ones before it updated, so
 * those are still installed.
 */
async function updateImports(
  { kind, names }: { kind: PackageKind; names: readonly string[] },
  ops: WebOperations,
): Promise<Api["updateImported"]["output"]> {
  const updated: string[] = [];
  let events: SyncEvent[] = [];
  try {
    for (const name of names) {
      // Git would ask for a password in the terminal, where nobody is looking.
      const [update] = await ops.updateImported(kind, name, {
        allowPrompt: false,
      });

      if (update?.changes.length) {
        updated.push(update.name);
      }
    }
  } finally {
    if (updated.length) {
      events = await ops.synchronize(undefined, { prompt: false });
    }
  }

  return { updated, events };
}

/** Every route's handler; `satisfies` checks each answers what `Api` promises. */
export const handlers = {
  state: route(inputs.state, (_, ops) => appState(ops)),
  account: route(inputs.account, (_, ops) => webAccount(ops)),
  sync: route(inputs.sync, async (_, ops) => ({
    events: await ops.synchronize(undefined, { prompt: false }),
  })),
  changeAssets: route(inputs.changeAssets, (input, ops) => {
    const { change, ...target } = input;

    return ops.changeAssets(change, target);
  }),
  renameAsset: route(inputs.renameAsset, (input, ops) =>
    ops.renameAsset(input),
  ),
  showPackage: route(inputs.showPackage, (input, ops) =>
    ops.showPackage(input.kind, input.name, input.origin),
  ),
  showMcp: route(inputs.showMcp, (input, ops) =>
    ops.showMcp(input.name, input.origin),
  ),
  listSets: route(inputs.listSets, (_, ops) => webSets(ops)),
  previewSet: route(inputs.previewSet, (input, ops) =>
    setPreview(input.origin, ops),
  ),
  installSet: route(inputs.installSet, (input, ops) => ops.installSet(input)),
  installSetAssets: route(inputs.installSetAssets, (input, ops) =>
    ops.installSetAssets(input),
  ),
  changeSet: route(inputs.changeSet, (input, ops) => {
    const { change, ...target } = input;

    return ops.changeSet(change, target);
  }),
  setKnowledge: route(inputs.setKnowledge, (input, ops) =>
    ops.setKnowledge(input.enabled),
  ),
  changeHarnesses: route(inputs.changeHarnesses, (input, ops) =>
    ops.changeHarnesses(input.change, input.harnesses),
  ),
  doctor: route(inputs.doctor, (_, ops) => ops.doctor()),
  scanNative: route(inputs.scanNative, (_, ops) => ops.scanNative()),
  adoptNative: route(inputs.adoptNative, (input, ops) =>
    ops.adoptNative(input.keys, input.keep),
  ),
  listAdoptions: route(inputs.listAdoptions, (_, ops) => ops.listAdoptions()),
  setAside: route(inputs.setAside, (input, ops) => ops.setAside(input)),
  listRestorable: route(inputs.listRestorable, (_, ops) =>
    ops.listRestorable(),
  ),
  restoreOriginal: route(inputs.restoreOriginal, (input, ops) =>
    ops.restoreOriginal(input),
  ),
  undoAdoption: route(inputs.undoAdoption, (input, ops) =>
    ops.undoAdoption(input),
  ),
  mcpValues: route(inputs.mcpValues, async (_, ops) => ({
    servers: await ops.checkedMcpServers(),
    kept: await ops.listKeptValues(),
  })),
  keepMcpValue: route(inputs.keepMcpValue, (input, ops) =>
    ops.keepMcpValue(
      { server: input.server, variable: input.variable },
      input.kept,
    ),
  ),
  forgetMcpValue: route(inputs.forgetMcpValue, (input, ops) =>
    ops.forgetMcpValue(input),
  ),
  assignKeptValue: route(inputs.assignKeptValue, (input, ops) =>
    ops.assignKeptValue(input),
  ),
  forgetUnassignedValue: route(inputs.forgetUnassignedValue, (input, ops) =>
    ops.forgetUnassignedValue(input.variable),
  ),
  adaptHook: route(inputs.adaptHook, (input, ops) =>
    ops.adaptHook(input.name, input.origin, input.targets),
  ),
  testHook: route(inputs.testHook, (input, ops) => {
    const { name, origin, input: json, ...options } = input;

    return ops.testHook(name, origin, { ...options, input: { json } });
  }),
  checkImports: route(inputs.checkImports, (input, ops) =>
    ops.checkImports(input.kind),
  ),
  updateImported: route(inputs.updateImported, (input, ops) =>
    updateImports(input, ops),
  ),
  knowledgeList: route(inputs.knowledgeList, (_, ops) => webKnowledge(ops)),
  knowledgeGet: route(inputs.knowledgeGet, (input, ops) =>
    ops.knowledgeGet(input.name),
  ),
  previewAdd: route(inputs.previewAdd, (input, ops) =>
    previewAdd(input.kind, input.source, ops.runtime),
  ),
  addPackages: route(inputs.addPackages, (input, ops) =>
    addPackages(input, ops.runtime),
  ),
  addMcp: route(inputs.addMcp, (input, ops) => addMcpJson(input, ops.runtime)),
} satisfies { [K in RouteName]: Handler<K> };

export const isRouteName = (name: string): name is RouteName =>
  Object.hasOwn(handlers, name);
