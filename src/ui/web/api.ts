/**
 * The contract between `barndog ui`'s server and its browser client: each
 * operation's request body, validated by a Zod schema, and the type of what
 * comes back. The client imports `Api` as a type only, so a route that changes
 * shape fails to compile on both sides.
 */
import { z } from "zod";
import { assetKindList } from "../../features/asset-kinds/index.js";
import { harnesses, hookHarnesses } from "../../harnesses/registry.js";
import type { Harness } from "../../harnesses/types.js";
import type { AssetKind } from "../../config/selection.js";
import type { InventoryState } from "../../features/inventory/index.js";
import type {
  Applied,
  ListedSubscription,
  SelectionOutcome,
  SetPreview,
  SetsList,
} from "../../features/environment/operations.js";
import type {
  HarnessesApplied,
  HarnessStatus,
} from "../../features/environment/harnesses.js";
import type { AuthStatus } from "../../features/auth/session.js";
import type { SyncEvent } from "../../features/environment/events.js";
import type { DoctorReport } from "../../features/doctor/check.js";
import type { PackageDetails } from "../../features/inventory/show.js";
import type { ShownMcp } from "../../features/mcps/index.js";
import type { Adaptation } from "../../features/hooks/adapt.js";
import type { HookTestResult } from "../../features/hooks/test.js";
import type { NativeScan } from "../../features/adoption/scan.js";
import type { AdoptionResult } from "../../features/adoption/adopt.js";
import type { AdoptionSummary } from "../../features/adoption/record.js";
import type {
  Restorable,
  RestoreResult,
} from "../../features/adoption/restorable.js";
import type { SetAsideResult } from "../../features/adoption/set-aside.js";
import type { UndoResult } from "../../features/adoption/undo.js";
import type {
  CheckedMcpServer,
  KeptValueChange,
  KeptVariable,
} from "../../features/mcps/values.js";
import type { ImportCheck } from "../../features/imports/local.js";
import type { Added } from "../add-asset.js";
import type {
  KnowledgeDocument,
  KnowledgeListing,
} from "../../features/knowledge/index.js";
import type { InvalidKnowledge } from "../../features/workspace/format.js";

/** Where assets come from, as the header names it. */
export type WorkspaceMode = "local" | "git" | "cloud";

/** An asset as the UI lists it: on this machine, or one the catalog offers. */
export type WebAsset = {
  id: string;
  kind: AssetKind;
  name: string;
  installedName: string;
  /** The origin selector, such as `org`, `team/web` or `local`; `—` for a leftover. */
  origin: string;
  /** The sets and choices that select it. */
  via: string[];
  /**
   * `available`: the workspace has it, this machine doesn't. `unavailable`: the
   * other way round, though it's still chosen, so every sync refuses until it's
   * removed. `invalid`: no sync installs it, or its new version, for `invalid`.
   */
  state: InventoryState | "available" | "unavailable" | "invalid";
  harnesses: Harness[];
  paths: string[];
  description: string;
  unsetVariables?: string[];
  variables?: string[];
  /** Why the workspace's files for it are invalid. */
  invalid?: string;
};

/** What failed, and the command or step that fixes it when one is known. */
type Problem = {
  message: string;
  fix?: string;
  command?: string;
};

/** Everything the app shows on first paint, loaded in one request. */
export type AppState = {
  workspace: {
    mode: WorkspaceMode;
    /** The server or repository; null for a local folder alone. */
    label: string | null;
    /** The local folder, on its own or active beside a Git or Cloud workspace. */
    localFolder: string | null;
  };
  home: string;
  harnesses: HarnessStatus[];
  knowledge: boolean;
  /** Why the workspace couldn't be read; the list then shows local state only. */
  offline: string | null;
  /** Why the catalog of assets to install couldn't be loaded, and the fix. */
  catalogProblem: Problem | null;
  assets: WebAsset[];
  moving: { kind: string; name: string; to: string }[];
};

/** Who is signed in to the Cloud workspace, and in which organization. */
export type WebAccount = {
  server: string;
  organization: Pick<AuthStatus["context"]["organization"], "name" | "slug">;
  developer: Pick<AuthStatus["context"]["developer"], "name" | "slug" | "role">;
};

/**
 * `sets list` with each set's `origin`: the selector the other set routes take,
 * such as `org`, `team/web` or `local`. The page never builds one itself, as a
 * local folder beside a shared workspace is also a scope of type `org`.
 */
export type WebSets = {
  available: (SetsList["available"][number] & { origin: string })[];
  subscriptions: (ListedSubscription & { origin: string })[];
  diagnostics: SetsList["diagnostics"];
};

/** What a set holds, and which of it the selection already installs. */
export type WebSetPreview = {
  assets: { id: string; kind: AssetKind; name: string }[];
  selectedAssetIds: SetPreview["selectedAssetIds"];
};

/** The documents agents can read, and the files left out of them, each with why. */
export type WebKnowledge = {
  documents: KnowledgeListing[];
  problems: InvalidKnowledge[];
};

/** What a source offers, and whether it's a plain folder (copied or moved) or a repo (followed). */
export type AddPreview = {
  candidates: AddCandidate[];
  skipped: string[];
  folder: boolean;
};

/** One asset a source offers before anything is added. */
type AddCandidate = {
  name: string;
  /** The folder inside the source; empty for its root. */
  root: string;
  description: string;
};

const kind = z.enum(assetKindList);
/** Kinds whose installed name can clash with one a coding tool already has. */
const namedKind = z.enum(["skill", "mcp"]);
const packageKind = z.enum(["skill", "hook"]);
const harness = z.enum(harnesses);
const hookHarness = z.enum(hookHarnesses);

const overrides = z.object({
  overrides: z.enum(["preserve", "clear"]).optional(),
  resolution: z
    .object({
      type: z.literal("per-asset"),
      decisions: z.array(
        z.object({
          assetId: z.string(),
          choice: z.enum(["preserve", "clear"]),
        }),
      ),
    })
    .optional(),
});

const named = z.object({ name: z.string().min(1), origin: z.string().min(1) });
const serverVariable = z.object({
  server: z.string().min(1),
  variable: z.string().min(1),
});

/** Request bodies, one per route. */
export const inputs = {
  state: z.object({}),
  account: z.object({}),
  sync: z.object({}),
  changeAssets: z
    .object({
      change: z.enum(["install", "remove", "enable", "disable"]),
      kind,
      ids: z.array(z.string()).min(1),
    })
    .extend(overrides.shape),
  renameAsset: z.object({
    kind,
    name: z.string().min(1),
    origin: z.string().optional(),
    as: z.string().min(1).optional(),
    reset: z.boolean().optional(),
  }),
  showPackage: named.extend({ kind: packageKind }),
  showMcp: named,
  listSets: z.object({}),
  previewSet: z.object({ origin: z.string().min(1) }),
  installSet: z
    .object({
      origin: z.string().min(1),
      mode: z.enum(["recommended", "optional", "all"]).optional(),
    })
    .extend(overrides.shape),
  installSetAssets: z.object({
    origin: z.string().min(1),
    assetIds: z.array(z.string()).min(1),
  }),
  changeSet: z
    .object({
      change: z.enum(["remove", "enable", "disable"]),
      origin: z.string().min(1),
    })
    .extend(overrides.shape),
  setKnowledge: z.object({ enabled: z.boolean() }),
  changeHarnesses: z.object({
    change: z.enum(["enable", "disable"]),
    harnesses: z.array(harness).min(1),
  }),
  doctor: z.object({}),
  scanNative: z.object({}),
  adoptNative: z.object({
    keys: z.array(z.string()).min(1),
    keep: z.array(serverVariable),
  }),
  listAdoptions: z.object({}),
  setAside: z.object({
    asset: z.object({
      id: z.string().min(1),
      kind: namedKind,
      name: z.string().min(1),
      origin: z.string().min(1),
    }),
    name: z.string().min(1),
    harnesses: z.array(harness).min(1),
  }),
  listRestorable: z.object({}),
  /** By name, or `kind/name` as `listRestorable` keys it. */
  restoreOriginal: z.object({ name: z.string().min(1) }),
  undoAdoption: z.object({
    id: z.string().optional(),
    only: z.array(z.string()).optional(),
  }),
  mcpValues: z.object({}),
  keepMcpValue: serverVariable.extend({
    kept: z.union([
      z.object({ value: z.string() }),
      z.object({ from: z.string().min(1) }),
    ]),
  }),
  forgetMcpValue: serverVariable,
  assignKeptValue: serverVariable,
  forgetUnassignedValue: z.object({ variable: z.string().min(1) }),
  adaptHook: named.extend({ targets: z.array(hookHarness).optional() }),
  testHook: named.extend({
    harness: hookHarness,
    /** The JSON event itself; the command line takes a file of it. */
    input: z.string(),
    event: z.string(),
    /** Counts from 1, among the event's commands. */
    handler: z.number().int().positive(),
  }),
  checkImports: z.object({ kind: packageKind }),
  updateImported: z.object({
    kind: packageKind,
    names: z.array(z.string().min(1)).min(1),
  }),
  knowledgeList: z.object({}),
  knowledgeGet: z.object({ name: z.string().min(1) }),
  previewAdd: z.object({ kind: packageKind, source: z.string().min(1) }),
  addPackages: z.object({
    kind: packageKind,
    source: z.string().min(1),
    only: z.array(z.string()).min(1),
    as: z.string().min(1).optional(),
    updates: z.enum(["manual", "fork", "auto"]).optional(),
    transfer: z.enum(["copy", "move"]).optional(),
  }),
  addMcp: z.object({
    json: z.string().min(1),
    /** What to call the server, when the JSON holds one. */
    name: z.string().min(1).optional(),
    /** The server signs in through a browser in each coding tool. */
    oauth: z.boolean().optional(),
    /** Replace entries the coding tools already have under the same name. */
    replace: z.boolean().optional(),
  }),
} as const;

type Input<K extends keyof typeof inputs> = z.infer<(typeof inputs)[K]>;

/** The value each route answers with. */
type Outputs = {
  state: AppState;
  account: WebAccount;
  sync: { events: SyncEvent[] };
  changeAssets: SelectionOutcome;
  renameAsset: Applied;
  showPackage: PackageDetails;
  showMcp: ShownMcp;
  listSets: WebSets;
  previewSet: WebSetPreview;
  installSet: SelectionOutcome;
  installSetAssets: Applied;
  changeSet: SelectionOutcome;
  setKnowledge: Applied;
  changeHarnesses: HarnessesApplied;
  doctor: DoctorReport;
  scanNative: NativeScan;
  adoptNative: AdoptionResult;
  listAdoptions: AdoptionSummary[];
  setAside: SetAsideResult;
  listRestorable: Restorable[];
  restoreOriginal: RestoreResult;
  undoAdoption: UndoResult;
  mcpValues: { servers: CheckedMcpServer[]; kept: KeptVariable[] };
  keepMcpValue: KeptValueChange;
  forgetMcpValue: KeptValueChange;
  assignKeptValue: KeptValueChange;
  forgetUnassignedValue: KeptValueChange;
  adaptHook: Adaptation;
  testHook: HookTestResult;
  checkImports: ImportCheck[];
  updateImported: { updated: string[]; events: SyncEvent[] };
  knowledgeList: WebKnowledge;
  knowledgeGet: KnowledgeDocument;
  previewAdd: AddPreview;
  addPackages: Added;
  addMcp: Added;
};

export type RouteName = keyof typeof inputs & keyof Outputs;

/** Every route, what it takes and what it answers. */
export type Api = {
  [K in RouteName]: { input: Input<K>; output: Outputs[K] };
};

/** The body of a failed request, shaped like `--json` errors. */
export type ApiFailure = { error: Problem };
