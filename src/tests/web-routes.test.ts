import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod";
import { saveSettings, SetupRequiredError } from "../config/settings.js";
import { CliError } from "../errors.js";
import { ensureLocalWorkspace } from "../features/imports/local.js";
import { handlers, isRouteName, type WebOperations } from "../ui/web/routes.js";
import type { RuntimeContext } from "../runtime.js";
import { testRuntime } from "./runtime.js";

let home: string;
let runtime: RuntimeContext;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "barndog-routes-"));
  runtime = testRuntime(home, { env: { ...process.env, HOME: home } });
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

type Call = [operation: string, args: unknown[]];

/** Every operation records how it was called and answers with its own name. */
function recorder(answers: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const ops = new Proxy(
    { runtime },
    {
      get: (target, property) => {
        if (property === "runtime") {
          return target.runtime;
        }

        return async (...args: unknown[]) => {
          calls.push([String(property), args]);
          const answer = answers[String(property)];
          if (answer instanceof Error) {
            throw answer;
          }

          return answer ?? String(property);
        };
      },
    },
  ) as unknown as WebOperations;

  return { ops, calls };
}

const id = "8f1c2e4a-3b5d-4e6f-8a9b-0c1d2e3f4a5b";

// Each route hands its body to the same operation the command calls.
for (const [route, body, expected] of [
  ["sync", {}, ["synchronize", [undefined, { prompt: false }]]],
  [
    "changeAssets",
    { change: "disable", kind: "skill", ids: [id], overrides: "preserve" },
    [
      "changeAssets",
      ["disable", { kind: "skill", ids: [id], overrides: "preserve" }],
    ],
  ],
  [
    "renameAsset",
    { kind: "mcp", name: "github", as: "gh" },
    ["renameAsset", [{ kind: "mcp", name: "github", as: "gh" }]],
  ],
  [
    "showPackage",
    { kind: "hook", name: "guard", origin: "local" },
    ["showPackage", ["hook", "guard", "local"]],
  ],
  [
    "showMcp",
    { name: "github", origin: "org" },
    ["showMcp", ["github", "org"]],
  ],
  [
    "installSet",
    { origin: "team/web", mode: "all" },
    ["installSet", [{ origin: "team/web", mode: "all" }]],
  ],
  [
    "installSetAssets",
    { origin: "team/web", assetIds: [id] },
    ["installSetAssets", [{ origin: "team/web", assetIds: [id] }]],
  ],
  [
    "changeSet",
    { change: "disable", origin: "org" },
    ["changeSet", ["disable", { origin: "org" }]],
  ],
  ["setKnowledge", { enabled: false }, ["setKnowledge", [false]]],
  [
    "changeHarnesses",
    { change: "enable", harnesses: ["codex"] },
    ["changeHarnesses", ["enable", ["codex"]]],
  ],
  ["doctor", {}, ["doctor", []]],
  ["scanNative", {}, ["scanNative", []]],
  [
    "adoptNative",
    {
      keys: ["claude/mcp/sentry"],
      keep: [{ server: "sentry", variable: "TOKEN" }],
    },
    [
      "adoptNative",
      [["claude/mcp/sentry"], [{ server: "sentry", variable: "TOKEN" }]],
    ],
  ],
  ["listAdoptions", {}, ["listAdoptions", []]],
  [
    "setAside",
    {
      asset: { id, kind: "mcp", name: "railway", origin: "local" },
      name: "railway",
      harnesses: ["cursor"],
    },
    [
      "setAside",
      [
        {
          asset: { id, kind: "mcp", name: "railway", origin: "local" },
          name: "railway",
          harnesses: ["cursor"],
        },
      ],
    ],
  ],
  ["listRestorable", {}, ["listRestorable", []]],
  [
    "restoreOriginal",
    { name: "mcp/railway" },
    ["restoreOriginal", [{ name: "mcp/railway" }]],
  ],
  [
    "undoAdoption",
    { id: "a1", only: ["claude/skill/review"] },
    ["undoAdoption", [{ id: "a1", only: ["claude/skill/review"] }]],
  ],
  [
    "keepMcpValue",
    { server: "github", variable: "TOKEN", kept: { from: "GITHUB_TOKEN" } },
    [
      "keepMcpValue",
      [{ server: "github", variable: "TOKEN" }, { from: "GITHUB_TOKEN" }],
    ],
  ],
  [
    "forgetMcpValue",
    { server: "github", variable: "TOKEN" },
    ["forgetMcpValue", [{ server: "github", variable: "TOKEN" }]],
  ],
  [
    "assignKeptValue",
    { server: "github", variable: "TOKEN" },
    ["assignKeptValue", [{ server: "github", variable: "TOKEN" }]],
  ],
  [
    "forgetUnassignedValue",
    { variable: "TOKEN" },
    ["forgetUnassignedValue", ["TOKEN"]],
  ],
  [
    "adaptHook",
    { name: "guard", origin: "local", targets: ["codex"] },
    ["adaptHook", ["guard", "local", ["codex"]]],
  ],
  [
    "testHook",
    {
      name: "guard",
      origin: "local",
      harness: "claude",
      input: "{}",
      event: "Stop",
      handler: 2,
    },
    [
      "testHook",
      [
        "guard",
        "local",
        { harness: "claude", input: { json: "{}" }, event: "Stop", handler: 2 },
      ],
    ],
  ],
  ["checkImports", { kind: "hook" }, ["checkImports", ["hook"]]],
  ["knowledgeGet", { name: "style" }, ["knowledgeGet", ["style"]]],
] as const) {
  test(`route ${route} calls its operation`, async () => {
    assertRoute(route);
    const { ops, calls } = recorder();
    await handlers[route](body, ops);
    expect(calls).toStrictEqual([expected]);
  });
}

function assertRoute(name: string): asserts name is keyof typeof handlers {
  expect(isRouteName(name)).toBe(true);
}

test("routes refuse bodies their schema doesn't accept, before calling anything", async () => {
  const { ops, calls } = recorder();

  for (const [route, body] of [
    ["changeAssets", { change: "delete", kind: "skill", ids: [id] }],
    ["changeAssets", { change: "remove", kind: "skill", ids: [] }],
    ["changeHarnesses", { change: "enable", harnesses: ["vim"] }],
    ["keepMcpValue", { server: "github", variable: "TOKEN", kept: {} }],
    [
      "testHook",
      {
        name: "guard",
        origin: "local",
        harness: "opencode",
        input: "{}",
        event: "Stop",
        handler: 1,
      },
    ],
    ["updateImported", { kind: "skill", names: [] }],
  ] as const) {
    await expect(
      handlers[route](body, ops),
      `${route} ${JSON.stringify(body)}`,
    ).rejects.toBeInstanceOf(ZodError);
  }

  expect(calls).toStrictEqual([]);
  expect(isRouteName("people")).toBe(false);
  expect(isRouteName("hasOwnProperty")).toBe(false);
});

test("MCP values read the servers sync recorded and the values BarnDog keeps", async () => {
  const { ops } = recorder({
    checkedMcpServers: [{ id, unset: ["TOKEN"] }],
    listKeptValues: [],
  });

  expect(await handlers.mcpValues({}, ops)).toStrictEqual({
    servers: [{ id, unset: ["TOKEN"] }],
    kept: [],
  });
});

test("documents come with the files that can't be read, looked for once the list is up to date", async () => {
  const documents = [{ name: "style" }];
  const problems = [{ path: "org/knowledge/broken.md", reason: "No" }];
  const { ops, calls } = recorder({
    knowledgeList: documents,
    knowledgeProblems: problems,
  });

  expect(await handlers.knowledgeList({}, ops)).toStrictEqual({
    documents,
    problems,
  });

  expect(calls).toStrictEqual([
    ["knowledgeList", []],
    ["knowledgeProblems", []],
  ]);

  // As in `knowledge list`, a check that fails doesn't take the list with it.
  const failing = recorder({
    knowledgeList: documents,
    knowledgeProblems: new Error("No permission"),
  });

  expect(await handlers.knowledgeList({}, failing.ops)).toStrictEqual({
    documents,
    problems: [],
  });
});

/* ---------- Sets ---------- */

test("each set is named by the selector the other set routes take", async () => {
  const ids = {
    org: "10000000-0000-4000-8000-000000000001",
    local: "10000000-0000-4000-8000-000000000002",
    left: "10000000-0000-4000-8000-000000000003",
  };

  const org = { type: "org", id: ids.org, slug: "acme", name: "Acme" };
  // A local folder kept beside a shared workspace is also a scope of type org.
  const local = {
    type: "org",
    id: ids.local,
    slug: "local",
    name: "My workspace",
    localOnly: true,
  };

  const subscribed = (type: string, scopeId: string, count: number | null) => ({
    scope: { type, id: scopeId },
    mode: "all",
    enabled: true,
    assetCount: count,
  });

  const { ops } = recorder({
    listSets: {
      available: [org, local],
      subscriptions: [
        subscribed("org", ids.org, 4),
        subscribed("org", ids.local, 1),
        subscribed("team", ids.left, null),
      ],
      diagnostics: [],
    },
  });

  const sets = await handlers.listSets({}, ops);
  expect(sets.available.map((s) => s.origin)).toStrictEqual(["org", "local"]);
  expect(sets.subscriptions.map((s) => s.origin)).toStrictEqual([
    "org",
    "local",
    `team/${ids.left}`,
  ]);
});

test("a set's preview names its assets without sending their files", async () => {
  const asset = { id, kind: "skill", name: "review" };
  const { ops, calls } = recorder({
    previewSet: {
      assets: [
        {
          ...asset,
          description: "Reviews diffs",
          entries: [{ path: "SKILL.md", data: Buffer.from("Steps.") }],
        },
      ],
      selectedAssetIds: [id],
    },
  });

  expect(await handlers.previewSet({ origin: "team/web" }, ops)).toStrictEqual({
    assets: [asset],
    selectedAssetIds: [id],
  });

  expect(calls).toStrictEqual([["previewSet", ["team/web"]]]);
});

/* ---------- Updating imported assets ---------- */

/** An update of every asset but `unchanged`, which already matches its repo, and `broken`, which fails. */
const fakeUpdate = async (_kind: string, name: string | undefined) => {
  if (name === "broken") {
    throw new CliError("broken was edited locally.");
  }

  return [
    {
      name: String(name),
      commit: "c1",
      changes: name === "unchanged" ? [] : [{ path: "SKILL.md" }],
    },
  ];
};

function updating() {
  const { ops, calls } = recorder({ synchronize: [{ type: "notice" }] });

  return {
    calls,
    ops: new Proxy(ops, {
      get: (target, property, receiver) =>
        property === "updateImported"
          ? async (...args: [string, string | undefined, unknown]) => {
              calls.push(["updateImported", args]);

              return fakeUpdate(args[0], args[1]);
            }
          : Reflect.get(target, property, receiver),
    }),
  };
}

test("updating imported assets takes each by name without prompting, then syncs once", async () => {
  const { ops, calls } = updating();

  expect(
    await handlers.updateImported(
      { kind: "skill", names: ["review", "unchanged", "lint"] },
      ops,
    ),
  ).toStrictEqual({
    updated: ["review", "lint"],
    events: [{ type: "notice" }],
  });

  expect(calls).toStrictEqual([
    ["updateImported", ["skill", "review", { allowPrompt: false }]],
    ["updateImported", ["skill", "unchanged", { allowPrompt: false }]],
    ["updateImported", ["skill", "lint", { allowPrompt: false }]],
    ["synchronize", [undefined, { prompt: false }]],
  ]);
});

test("an update that fails still installs the ones before it, and one that changes nothing syncs nothing", async () => {
  const failing = updating();
  await expect(
    handlers.updateImported(
      { kind: "skill", names: ["review", "broken", "lint"] },
      failing.ops,
    ),
  ).rejects.toThrow("broken was edited locally.");

  expect(failing.calls.map(([operation]) => operation)).toStrictEqual([
    "updateImported",
    "updateImported",
    "synchronize",
  ]);

  const idle = updating();
  expect(
    await handlers.updateImported(
      { kind: "hook", names: ["unchanged"] },
      idle.ops,
    ),
  ).toStrictEqual({ updated: [], events: [] });

  expect(idle.calls.map(([operation]) => operation)).toStrictEqual([
    "updateImported",
  ]);
});

/* ---------- State ---------- */

const catalogSkill = {
  id,
  kind: "skill",
  name: "review",
  origin: { type: "org", id, slug: "acme" },
  version: { number: 1, description: "Reviews diffs" },
};

const emptyInventory = {
  harnesses: ["claude"],
  server: "https://barndog.example",
  knowledge: true,
  offline: null,
  items: [],
  moving: [],
};

test("state needs a set-up machine", async () => {
  const { ops } = recorder();
  await expect(handlers.state({}, ops)).rejects.toBeInstanceOf(
    SetupRequiredError,
  );
});

test("state names the workspace and lists what the catalog offers, with descriptions", async () => {
  await saveSettings(
    {
      harnesses: ["claude"],
      gitWorkspace: {
        url: "https://example.com/acme/assets.git",
        branch: "main",
        workspaceId: id,
      },
      localWorkspace: { path: join(home, "local"), workspaceId: id },
    },
    home,
  );

  const { ops } = recorder({
    inventory: emptyInventory,
    listHarnesses: [],
    searchCatalog: [catalogSkill],
  });

  const state = await handlers.state({}, ops);
  expect(state.workspace).toStrictEqual({
    mode: "git",
    label: "https://barndog.example",
    localFolder: join(home, "local"),
  });

  expect(state.catalogProblem).toBeNull();
  expect(
    state.assets.map((a) => [a.name, a.state, a.description]),
  ).toContainEqual(["review", "available", "Reviews diffs"]);
});

test("state lists what's on this machine first, and offers only the rest of the catalog", async () => {
  await saveSettings({ harnesses: ["claude"] }, home);

  const otherId = "8f2c3d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const { ops } = recorder({
    inventory: {
      ...emptyInventory,
      items: [
        {
          id,
          kind: "skill",
          name: "review",
          installedName: "review",
          origin: "org",
          via: ["org"],
          state: "installed",
          harnesses: ["claude"],
          paths: [],
        },
      ],
    },
    listHarnesses: [],
    searchCatalog: [
      catalogSkill,
      { ...catalogSkill, id: otherId, name: "lint" },
    ],
  });

  const state = await handlers.state({}, ops);
  const listed = [...new Set(state.assets.map((a) => `${a.name} ${a.state}`))];

  expect(listed).toStrictEqual(["review installed", "lint available"]);
});

test("state tells an asset the workspace dropped from one that's no longer selected", async () => {
  const goneId = "8f2c3d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  await saveSettings(
    {
      harnesses: ["claude"],
      connection: {
        server: "https://barndog.example",
        organizationId: id,
        developerId: id,
      },
      environment: {
        subscriptions: [],
        individualAssetIds: [goneId],
        excludedAssetIds: [],
        disabledAssetIds: [],
      },
    },
    home,
  );

  const leftover = (assetId: string, name: string) => ({
    id: assetId,
    kind: "skill",
    name,
    installedName: name,
    origin: "—",
    via: [],
    state: "removing",
    harnesses: ["claude"],
    paths: [],
  });

  const { ops } = recorder({
    inventory: {
      ...emptyInventory,
      items: [leftover(goneId, "lint"), leftover(id, "review")],
    },
    listHarnesses: [],
    searchCatalog: [],
  });

  const { assets } = await handlers.state({}, ops);
  expect(assets.map((a) => [a.name, a.state])).toStrictEqual([
    ["lint", "unavailable"],
    ["review", "removing"],
  ]);
});

test("state calls an asset invalid when that keeps a sync from installing or updating it", async () => {
  await saveSettings({ harnesses: ["claude"] }, home);
  const reason = "SKILL.md needs a description";
  const item = (name: string, state: string, invalid?: string) => ({
    id: name,
    kind: "skill",
    name,
    installedName: name,
    origin: "org",
    via: ["org"],
    state,
    harnesses: [],
    paths: [],
    ...(invalid ? { invalid } : {}),
  });

  const { ops, calls } = recorder({
    inventory: {
      ...emptyInventory,
      items: [
        item("fine", "pending"),
        item("new", "pending", reason),
        item("newer", "outdated", reason),
        item("server", "installed", reason),
        item("edited", "modified", reason),
        item("off", "disabled", reason),
      ],
    },
    listHarnesses: [],
    searchCatalog: [],
  });

  const { assets } = await handlers.state({}, ops);
  expect(assets.map((a) => [a.name, a.state, a.invalid])).toStrictEqual([
    ["fine", "pending", undefined],
    ["new", "invalid", reason],
    ["newer", "invalid", reason],
    ["server", "invalid", reason],
    ["edited", "modified", reason],
    ["off", "disabled", reason],
  ]);

  expect(calls).toContainEqual([
    "inventory",
    [{ checkVariables: true, explainInvalid: true }],
  ]);
});

test("state still loads when a catalog can't, and says why", async () => {
  await saveSettings({ harnesses: ["claude"] }, home);
  const { ops } = recorder({
    inventory: { ...emptyInventory, server: null },
    listHarnesses: [],
    searchCatalog: new CliError(
      "The server can't be reached.",
      "barndog doctor",
    ),
  });

  const state = await handlers.state({}, ops);
  expect(state.workspace).toStrictEqual({
    mode: "local",
    label: null,
    localFolder: null,
  });

  expect(state.catalogProblem).toMatchObject({
    message: "The server can't be reached.",
    fix: "barndog doctor",
  });

  expect(state.assets).toStrictEqual([]);
});

test("a local workspace names its folder, for Settings", async () => {
  const path = join(home, "assets");
  await saveSettings(
    { harnesses: ["claude"], localWorkspace: { path, workspaceId: id } },
    home,
  );

  const { ops } = recorder({
    inventory: { ...emptyInventory, server: null },
    listHarnesses: [],
    searchCatalog: [],
  });

  expect((await handlers.state({}, ops)).workspace).toStrictEqual({
    mode: "local",
    label: null,
    localFolder: path,
  });
});

test("account names the organization and developer, and nothing else the server sent", async () => {
  const { ops } = recorder({
    account: {
      server: "https://barndog.example",
      context: {
        organization: { id, name: "Acme", slug: "acme" },
        developer: {
          id,
          name: "Ann",
          slug: "ann",
          role: "developer",
          email: "ann@example.com",
        },
      },
    },
  });

  expect(await handlers.account({}, ops)).toStrictEqual({
    server: "https://barndog.example",
    organization: { name: "Acme", slug: "acme" },
    developer: { name: "Ann", slug: "ann", role: "developer" },
  });
});

test("a Cloud workspace is named by its server", async () => {
  await saveSettings(
    {
      harnesses: ["claude"],
      connection: {
        server: "https://barndog.example",
        organizationId: id,
        developerId: id,
      },
    },
    home,
  );

  const { ops } = recorder({
    inventory: emptyInventory,
    listHarnesses: [],
    searchCatalog: [],
  });

  expect((await handlers.state({}, ops)).workspace.mode).toBe("cloud");
});

/* ---------- Adding from a folder ---------- */

/** A local folder set up and subscribed to, as the first asset added leaves it. */
async function localWorkspace() {
  await saveSettings({ harnesses: ["claude"] }, home);

  return (await ensureLocalWorkspace(runtime)).path;
}

/** The local folder's assets of one kind, without the file that keeps an empty folder in Git. */
const held = async (workspace: string, kind: "skills" | "mcp") =>
  (await readdir(join(workspace, "org", kind))).filter(
    (name) => name !== ".gitkeep",
  );

async function skillFolder(names: string[]) {
  const source = join(home, "skills");
  for (const name of names) {
    await mkdir(join(source, name), { recursive: true });
    await writeFile(
      join(source, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Helps with ${name}.\n---\n\nSteps.\n`,
    );
  }

  await mkdir(join(source, "notes"), { recursive: true });
  await writeFile(join(source, "notes", "README.md"), "Not a Skill.");

  return source;
}

test("previewing a folder lists its Skills without adding anything", async () => {
  await localWorkspace();
  const source = await skillFolder(["review", "deploy"]);
  const { ops } = recorder();

  const preview = await handlers.previewAdd({ kind: "skill", source }, ops);
  expect(preview.folder).toBe(true);
  expect(
    preview.candidates.map((c) => [c.name, c.description]).sort(),
  ).toStrictEqual([
    ["deploy", "Helps with deploy."],
    ["review", "Helps with review."],
  ]);

  expect(await readdir(source)).toContain("review");
});

test("a folder without Hooks offers none, and a missing source says so", async () => {
  const { ops } = recorder();
  const empty = join(home, "empty");
  await mkdir(empty);
  expect(
    await handlers.previewAdd({ kind: "hook", source: empty }, ops),
  ).toStrictEqual({ candidates: [], skipped: [], folder: true });

  await expect(
    handlers.previewAdd({ kind: "hook", source: join(home, "nowhere") }, ops),
  ).rejects.toThrow(/Can't find/);
});

test("adding chosen Skills copies only those and reports what happened", async () => {
  const workspace = await localWorkspace();
  const source = await skillFolder(["review", "deploy"]);
  const { ops } = recorder();

  const report = await handlers.addPackages(
    { kind: "skill", source, only: ["review"], transfer: "copy" },
    ops,
  );

  expect(report).toMatchObject({ added: ["review"], notes: [] });
  expect(report.events).toContainEqual({
    type: "installed",
    link: expect.objectContaining({
      harness: "claude",
      target: join(home, ".claude", "skills", "review"),
    }),
  });

  expect(await readdir(source)).toContain("review");

  const added = await held(workspace, "skills");
  expect(added).toStrictEqual(["review"]);
});

test("adding several Skills writes none of them when one name is taken", async () => {
  const workspace = await localWorkspace();
  const { ops } = recorder();
  await handlers.addPackages(
    {
      kind: "skill",
      source: await skillFolder(["review"]),
      only: ["review"],
      transfer: "copy",
    },
    ops,
  );

  const source = await skillFolder(["deploy", "review"]);
  await expect(
    handlers.addPackages(
      { kind: "skill", source, only: ["deploy", "review"], transfer: "move" },
      ops,
    ),
  ).rejects.toThrow(/A local Skill named review already exists/);

  expect(await held(workspace, "skills")).toStrictEqual(["review"]);

  // Nothing was moved out of the source either.
  expect((await readdir(source)).sort()).toStrictEqual([
    "deploy",
    "notes",
    "review",
  ]);
});

test("a server pasted without a name is added under the name the page asked for", async () => {
  const workspace = await localWorkspace();
  const { ops } = recorder();
  const json = JSON.stringify({ command: "npx", args: ["docs-mcp"] });

  await expect(handlers.addMcp({ json }, ops)).rejects.toBeInstanceOf(CliError);
  expect(await handlers.addMcp({ json, name: "docs" }, ops)).toMatchObject({
    added: ["docs"],
  });

  expect(await held(workspace, "mcp")).toStrictEqual(["docs.yaml"]);
});

test("adding MCP servers from pasted JSON reports each server", async () => {
  const workspace = await localWorkspace();
  const { ops } = recorder();

  const report = await handlers.addMcp(
    {
      json: JSON.stringify({
        mcpServers: { github: { command: "npx", args: ["github-mcp"] } },
      }),
    },
    ops,
  );

  expect(report.added).toStrictEqual(["github"]);
  expect(await held(workspace, "mcp")).toStrictEqual(["github.yaml"]);
});
