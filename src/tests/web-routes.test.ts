import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod";
import { saveSettings, SetupRequiredError } from "../config/settings.js";
import { CliError } from "../errors.js";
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
  ["listSets", {}, ["listSets", []]],
  ["previewSet", { origin: "team/web" }, ["previewSet", ["team/web"]]],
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
    "undoAdoption",
    { id: "a1", force: true },
    ["undoAdoption", [{ id: "a1", force: true }]],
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
  ["hookMatrix", {}, ["allHookCompatibility", []]],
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
    },
    [
      "testHook",
      ["guard", "local", { harness: "claude", input: "{}", event: "Stop" }],
    ],
  ],
  [
    "updateImported",
    { kind: "skill", dryRun: true },
    [
      "updateImported",
      ["skill", undefined, { force: undefined, dryRun: true }],
    ],
  ],
  ["knowledgeList", {}, ["knowledgeList", []]],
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
      { name: "guard", origin: "local", harness: "opencode", input: "{}" },
    ],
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
    recordedMcpServers: [{ id }],
    listKeptValues: [],
  });

  expect(await handlers.mcpValues({}, ops)).toStrictEqual({
    servers: [{ id }],
    kept: [],
  });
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

  expect(state.catalogProblem).toContain("can't be reached");
  expect(state.assets).toStrictEqual([]);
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

async function localWorkspace() {
  const folder = join(home, ".barndog", "workspace");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "barndog.yaml"),
    `version: 1\nworkspaceId: ${id}\nname: Local\nteams: {}\nrepositories: {}\noptional: []\n`,
  );

  await saveSettings(
    {
      harnesses: ["claude"],
      localWorkspace: { path: folder, workspaceId: id },
    },
    home,
  );

  return folder;
}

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

test("Hooks can't be previewed from a plain folder, and a missing source says so", async () => {
  await localWorkspace();
  const source = await skillFolder(["review"]);
  const { ops } = recorder();

  await expect(
    handlers.previewAdd({ kind: "hook", source }, ops),
  ).rejects.toBeInstanceOf(CliError);

  await expect(
    handlers.previewAdd({ kind: "skill", source: join(home, "missing") }, ops),
  ).rejects.toBeInstanceOf(CliError);
});

test("adding chosen Skills copies only those and reports what happened", async () => {
  const workspace = await localWorkspace();
  const source = await skillFolder(["review", "deploy"]);
  const { ops } = recorder();

  const report = await handlers.addPackages(
    { kind: "skill", source, only: ["review"], transfer: "copy" },
    ops,
  );

  expect(report.lines.join("\n")).toContain("Added review");
  expect(report.lines.join("\n")).not.toContain("\u001b[");
  expect(await readdir(source)).toContain("review");

  const added = await readdir(join(workspace, "org", "skills"));
  expect(added).toStrictEqual(["review"]);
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

  expect(report.lines.join("\n")).toContain("Added github");
  expect(await readdir(join(workspace, "org", "mcp"))).toStrictEqual([
    "github.yaml",
  ]);
});
