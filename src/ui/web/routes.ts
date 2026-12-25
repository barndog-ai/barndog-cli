/**
 * One handler per `barndog ui` route. Each validates its body with the schema
 * in `api.ts` and calls the same operation the matching command calls, so the
 * browser and the terminal can't drift apart.
 */
import type { z } from "zod";
import type { RuntimeContext } from "../../runtime.js";
import { readSettings, SetupRequiredError } from "../../config/settings.js";
import { friendlyMessage } from "../../errors.js";
import { assetKindList } from "../../features/asset-kinds/index.js";
import type { CatalogAsset } from "../../features/asset-kinds/index.js";
import type { AssetKind, PackageKind } from "../../config/selection.js";
import type { Harness, HookHarness } from "../../harnesses/types.js";
import type {
  Inventory,
  InventoryItem,
  InventoryOptions,
} from "../../features/inventory/index.js";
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
import type { HookCompatibilityRow } from "../../features/inventory/hook-matrix.js";
import type { Adaptation } from "../../features/hooks/adapt.js";
import type {
  HookTestOptions,
  HookTestResult,
} from "../../features/hooks/test.js";
import type { NativeScan } from "../../features/adoption/scan.js";
import type { AdoptionResult } from "../../features/adoption/adopt.js";
import type { AdoptionSummary } from "../../features/adoption/record.js";
import type { UndoResult, UndoTarget } from "../../features/adoption/undo.js";
import type {
  KeptValueChange,
  KeptVariable,
  ServerVariable,
} from "../../features/mcps/values.js";
import type { KeptChoice } from "../../features/mcps/import.js";
import type { KeptValue } from "../../features/secrets/index.js";
import type { McpServerRecord } from "../../config/state.js";
import type { ImportUpdate } from "../../features/imports/local.js";
import type {
  KnowledgeDocument,
  KnowledgeListing,
} from "../../features/knowledge/index.js";
import { assetListing } from "../assets.js";
import { clean, originLabel } from "../format.js";
import { addMcpJson, addPackages, previewAdd } from "./add.js";
import {
  inputs,
  type Api,
  type AppState,
  type RouteName,
  type WebAsset,
  type WorkspaceMode,
} from "./api.js";

/**
 * The operations the routes call, with the signatures `CommandContext` gives
 * them, so `barndog ui` hands over the same members its commands use and tests
 * fake only these.
 */
export type WebOperations = {
  runtime: RuntimeContext;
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
  recordedMcpServers: () => Promise<McpServerRecord[]>;
  listKeptValues: () => Promise<KeptVariable[]>;
  keepMcpValue: (
    target: ServerVariable,
    kept: KeptValue,
  ) => Promise<KeptValueChange>;
  forgetMcpValue: (target: ServerVariable) => Promise<KeptValueChange>;
  assignKeptValue: (target: ServerVariable) => Promise<KeptValueChange>;
  forgetUnassignedValue: (variable: string) => Promise<KeptValueChange>;
  allHookCompatibility: () => Promise<HookCompatibilityRow[]>;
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
    options: { force?: boolean; dryRun?: boolean },
  ) => Promise<ImportUpdate[]>;
  knowledgeList: (always?: boolean) => Promise<KnowledgeListing[]>;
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
    problem: failed ? friendlyMessage(failed.reason) : null,
  };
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
    ops.inventory({ checkVariables: true }),
    catalogs(ops),
    ops.listHarnesses(),
  ]);

  const descriptions = new Map(
    catalog.rows.map((row) => [row.id, row.version.description]),
  );

  const listed: Omit<WebAsset, "description">[] = [
    ...assetListing(inventory.items, {}),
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
      localFolder:
        mode === "local" ? null : (settings.localWorkspace?.path ?? null),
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

/** Every route's handler; `satisfies` checks each answers what `Api` promises. */
export const handlers = {
  state: route(inputs.state, (_, ops) => appState(ops)),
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
  listSets: route(inputs.listSets, (_, ops) => ops.listSets()),
  previewSet: route(inputs.previewSet, (input, ops) =>
    ops.previewSet(input.origin),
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
  undoAdoption: route(inputs.undoAdoption, (input, ops) =>
    ops.undoAdoption(input),
  ),
  mcpValues: route(inputs.mcpValues, async (_, ops) => {
    const [servers, kept] = await Promise.all([
      ops.recordedMcpServers(),
      ops.listKeptValues(),
    ]);

    return { servers, kept };
  }),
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
  hookMatrix: route(inputs.hookMatrix, (_, ops) => ops.allHookCompatibility()),
  adaptHook: route(inputs.adaptHook, (input, ops) =>
    ops.adaptHook(input.name, input.origin, input.targets),
  ),
  testHook: route(inputs.testHook, (input, ops) => {
    const { name, origin, ...options } = input;

    return ops.testHook(name, origin, options);
  }),
  updateImported: route(inputs.updateImported, (input, ops) =>
    ops.updateImported(input.kind, input.name, {
      force: input.force,
      dryRun: input.dryRun,
    }),
  ),
  knowledgeList: route(inputs.knowledgeList, (_, ops) => ops.knowledgeList()),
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
