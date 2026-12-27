/**
 * Runs the real `barndog ui` command and calls it the way the page does. A
 * route and the operation behind it can each be right alone and still disagree
 * about what one hands the other, which only a run of both together shows.
 */
import { assert, expect, test, vi, type TestContext } from "vitest";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import * as contract from "@barndog-ai/api-contract";
import { barndogPaths } from "../config/paths.js";
import { readSettings, saveSettings } from "../config/settings.js";
import { git } from "../features/workspace/git.js";
import { createProgram, type ProgramOptions } from "../program.js";
import { HTTP_STATUS } from "../shared/constants.js";
import type { Api, ApiFailure, RouteName } from "../ui/web/api.js";
import { cloud, ID, packages } from "./cloud.js";
import { testRuntime } from "./runtime.js";
import { sample } from "./sample.js";

/** How long the command may take to print its link, on a busy machine. */
const START_MS = 20_000;

/** One request the page makes: the route's answer, or its refusal as an error. */
type Call = <K extends RouteName>(
  route: K,
  input: Api[K]["input"],
) => Promise<Api[K]["output"]>;

/** node:http, as a Cloud test replaces `fetch` with its own server. */
function post(link: URL, route: string, input: unknown) {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const sent = request(
      new URL(`/api/${route}`, link),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-barndog-token": link.hash.replace("#token=", ""),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          }),
        );
      },
    );

    sent.on("error", reject);
    sent.end(JSON.stringify(input));
  });
}

/** Starts `barndog ui`, and stops it as Ctrl+C does when the test ends. */
async function openUi(t: TestContext, options: ProgramOptions): Promise<Call> {
  const lines: string[] = [];
  const running = createProgram({
    ...options,
    write: (line) => lines.push(line),
  }).parseAsync(["ui", "--no-browser"], { from: "user" });

  t.onTestFinished(async () => {
    process.emit("SIGINT");
    await running;
    expect(lines.at(-1)).toContain("stopped");
  });

  const printed = vi.waitFor(
    () => {
      const [url] =
        /http:\S+/.exec(stripVTControlCharacters(lines.join("\n"))) ?? [];

      assert(url, "barndog ui hasn't printed its link");

      return new URL(url);
    },
    { timeout: START_MS },
  );

  // A command that fails to start rejects first, and says why.
  const link = await Promise.race([
    printed,
    running.then(() => assert.fail("barndog ui stopped at once")),
  ]);

  return async (route, input) => {
    const { status, body } = await post(link, route, input);
    if (status !== HTTP_STATUS.ok) {
      throw new Error((body as ApiFailure).error.message);
    }

    return body as Api[typeof route]["output"];
  };
}

const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Helps with ${name}.\n---\n\n${body}\n`;

/** A machine set up for Claude Code, and folders beside it to add from. */
async function machine(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "barndog-flows-")));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  await mkdir(home);
  await saveSettings({ harnesses: ["claude"] }, home);

  const env = {
    ...process.env,
    HOME: home,
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.test",
  };

  const write = async (path: string, content: string | Buffer) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  };

  return {
    root,
    home,
    env,
    write,
    read: (path: string) => readFile(join(home, path), "utf8"),
    open: () => openUi(t, { home, env }),
    /** Commits what the folder holds, starting its repository the first time. */
    commit: async (repo: string, message: string) => {
      const run = (args: string[]) =>
        git(args, testRuntime(home, { env }), { repo });

      await run(["init", "--quiet", "--initial-branch=main"]);
      await run(["add", "."]);
      await run(["update-index", "--chmod=+x", "scripts/hook.sh"]);
      await run(["commit", "--quiet", "-m", message]);
    },
  };
}

test("assets added from the page are installed, tested, updated and removed", async (t) => {
  const m = await machine(t);
  const skills = join(m.root, "skills");
  await m.write(join(skills, "review", "SKILL.md"), skill("review", "Look."));
  await m.write(join(skills, "broken", "SKILL.md"), "No front matter.");
  const repo = join(m.root, "hooks");
  for (const { path, content } of packages.hook) {
    await m.write(join(repo, path), Buffer.from(content, "base64"));
  }

  await m.commit(repo, "First");
  const call = await m.open();

  const found = await call("previewAdd", { kind: "skill", source: skills });
  expect(found.candidates.map((c) => c.name)).toStrictEqual(["review"]);
  expect(found.skipped).toStrictEqual([expect.stringContaining("broken")]);

  await call("addPackages", {
    kind: "skill",
    source: skills,
    only: ["review"],
    transfer: "copy",
  });

  await call("addPackages", {
    kind: "hook",
    source: repo,
    only: ["release-notes"],
    updates: "manual",
  });

  const { assets } = await call("state", {});
  const added = Object.fromEntries(assets.map((a) => [a.name, a]));
  expect(added).toMatchObject({
    review: { kind: "skill", state: "installed" },
    "release-notes": { kind: "hook", state: "installed" },
  });

  // A Hook's details and test run, with the event typed in the page.
  const hook = { name: "release-notes", origin: "local" };
  expect(await call("showPackage", { kind: "hook", ...hook })).toMatchObject({
    events: { claude: ["SessionStart"] },
  });

  const event = {
    ...hook,
    harness: "claude",
    event: "SessionStart",
    handler: 1,
  } as const;

  expect(await call("testHook", { ...event, input: "{}" })).toMatchObject({
    exitCode: 0,
    stdout: expect.stringContaining("checked"),
  });

  await expect(call("testHook", { ...event, input: "{" })).rejects.toThrow(
    "The test input isn't valid JSON.",
  );

  const adapted = await call("adaptHook", { ...hook, targets: ["codex"] });
  expect(adapted.prompt).toContain("release-notes");

  // Each change reaches the coding tool at once.
  const skillId = added.review!.id;
  const link = ".claude/skills/review/SKILL.md";
  expect(await m.read(link)).toContain("Look.");
  await call("changeAssets", {
    change: "disable",
    kind: "skill",
    ids: [skillId],
  });

  await expect(m.read(link)).rejects.toThrow();
  await call("changeAssets", {
    change: "enable",
    kind: "skill",
    ids: [skillId],
  });

  expect(await m.read(link)).toContain("Look.");
  await call("renameAsset", { kind: "skill", name: "review", as: "look" });
  expect(await m.read(".claude/skills/look/SKILL.md")).toContain("name: look");
  await call("changeAssets", {
    change: "remove",
    kind: "skill",
    ids: [skillId],
  });

  await expect(m.read(".claude/skills/look/SKILL.md")).rejects.toThrow();

  // The Hook follows its repository when asked to.
  expect(await call("checkImports", { kind: "hook" })).toMatchObject([
    { type: "compared", name: "release-notes", changes: [] },
  ]);

  await m.write(join(repo, "scripts", "hook.sh"), "#!/bin/sh\necho second\n");
  await m.commit(repo, "Second");
  expect(await call("checkImports", { kind: "hook" })).toMatchObject([
    { name: "release-notes", changes: [{ path: "scripts/hook.sh" }] },
  ]);

  expect(
    await call("updateImported", { kind: "hook", names: ["release-notes"] }),
  ).toMatchObject({ updated: ["release-notes"] });

  expect(await call("testHook", { ...event, input: "{}" })).toMatchObject({
    stdout: expect.stringContaining("second"),
  });
});

test("an MCP server's values are kept, given, read from another variable and forgotten", async (t) => {
  const m = await machine(t);
  // Kept by an older BarnDog, which didn't say for which server.
  const { secrets } = barndogPaths(m.home);
  await m.write(
    secrets,
    JSON.stringify({ version: 1, values: { DOCS_KEY: "old", STRAY: "x" } }),
  );

  await chmod(secrets, 0o600);

  await m.write(
    join(m.home, ".claude.json"),
    JSON.stringify({ mcpServers: { docs: { command: "mine" } } }),
  );

  const call = await m.open();
  const json = JSON.stringify({
    docs: {
      url: "https://docs.example/mcp",
      headers: { "X-Key": "${DOCS_KEY}" },
    },
  });

  await expect(call("addMcp", { json })).rejects.toThrow(/already configured/);
  const { added, notes } = await call("addMcp", { json, replace: true });
  expect(added).toStrictEqual(["docs"]);
  expect(notes).toContainEqual(expect.stringMatching(/^Backup: /));

  const signIn = await call("addMcp", {
    json: JSON.stringify({ tracker: { url: "https://tracker.example/mcp" } }),
    oauth: true,
  });

  expect(signIn.notes).toContainEqual(
    expect.stringContaining("tracker signs in through each coding tool"),
  );

  expect(
    await call("showMcp", { name: "docs", origin: "local" }),
  ).toMatchObject({ unsetVariables: ["DOCS_KEY"] });

  const header = async () =>
    JSON.parse(await m.read(".claude.json")).mcpServers.docs.headers["X-Key"];

  const kept = async () =>
    (await call("mcpValues", {})).kept.map((value) => [
      value.server,
      value.variable,
      value.from,
    ]);

  const docs = { server: "docs", variable: "DOCS_KEY" };
  expect(await header()).toBe("${DOCS_KEY}");
  expect(await kept()).toStrictEqual([
    [null, "DOCS_KEY", undefined],
    [null, "STRAY", undefined],
  ]);

  await call("assignKeptValue", docs);
  expect(await header()).toBe("old");
  await call("forgetUnassignedValue", { variable: "STRAY" });
  await call("keepMcpValue", { ...docs, kept: { value: "new" } });
  expect(await header()).toBe("new");
  await call("keepMcpValue", { ...docs, kept: { from: "SHARED_KEY" } });
  expect(await header()).toBe("${SHARED_KEY}");
  expect(await kept()).toStrictEqual([["docs", "DOCS_KEY", "SHARED_KEY"]]);
  await call("forgetMcpValue", docs);
  expect(await header()).toBe("${DOCS_KEY}");

  const { servers } = await call("mcpValues", {});
  expect(
    Object.fromEntries(servers.map((s) => [s.installedName, s.unset])),
  ).toStrictEqual({ docs: ["DOCS_KEY"], tracker: [] });

  // Another coding tool gets the same servers, until it's turned off again.
  await call("changeHarnesses", { change: "enable", harnesses: ["cursor"] });
  expect(await m.read(".cursor/mcp.json")).toContain("docs.example");
  const { checks } = await call("doctor", {});
  expect(checks).toContainEqual(
    expect.objectContaining({ fix: "barndog mcp env set docs DOCS_KEY" }),
  );

  await call("changeHarnesses", { change: "disable", harnesses: ["cursor"] });
  expect(await m.read(".cursor/mcp.json")).not.toContain("docs.example");
});

test("what a coding tool already has is adopted from the page, and put back", async (t) => {
  const m = await machine(t);
  const original = ".claude/skills/mine/SKILL.md";
  await m.write(join(m.home, original), skill("mine", "My own."));
  const call = await m.open();

  const scan = await call("scanNative", {});
  expect(scan.assets.map((asset) => asset.key)).toStrictEqual([
    "claude/skill/mine",
  ]);

  await call("adoptNative", { keys: ["claude/skill/mine"], keep: [] });
  expect((await call("state", {})).assets).toMatchObject([
    { name: "mine", state: "installed", origin: "local" },
  ]);

  const [adoption] = await call("listAdoptions", {});
  await call("undoAdoption", { id: adoption!.id });
  expect(await m.read(original)).toContain("My own.");
  expect((await call("state", {})).assets).toStrictEqual([]);
});

test("a Cloud workspace's sets are subscribed to, changed and left from the page", async (t) => {
  const server = await cloud(t, { harnesses: ["claude"] });
  server.respond("GET", "/v1/environment/catalog", {
    assets: [sample(contract.environmentAssetSchema)],
    distributions: [
      {
        scope: { type: "org", id: ID },
        assets: [{ assetId: ID, mode: "recommended" }],
      },
    ],
  });

  const call = await openUi(t, { home: server.home });
  const installed = () =>
    readFile(
      join(server.home, ".claude/skills/release-notes/SKILL.md"),
      "utf8",
    );

  const { available } = await call("listSets", {});
  expect(available.map((set) => set.origin)).toStrictEqual(["org"]);
  expect(await call("previewSet", { origin: "org" })).toStrictEqual({
    assets: [{ id: ID, kind: "skill", name: "release-notes" }],
    selectedAssetIds: [],
  });

  await call("installSetAssets", { origin: "org", assetIds: [ID] });
  expect(await installed()).toContain("release-notes");
  await call("changeAssets", { change: "remove", kind: "skill", ids: [ID] });
  await expect(installed()).rejects.toThrow();

  // The removal is an exclusion, so subscribing asks what to do with it.
  const subscribe = { origin: "org", mode: "all" } as const;
  const asked = await call("installSet", subscribe);
  assert(asked.status === "decision-required");
  expect(asked.conflicts).toMatchObject([{ asset: { id: ID } }]);
  await call("installSet", {
    ...subscribe,
    resolution: {
      type: "per-asset",
      decisions: [{ assetId: ID, choice: "clear" }],
    },
  });

  expect(await installed()).toContain("release-notes");
  await call("changeSet", { change: "disable", origin: "org" });
  await expect(installed()).rejects.toThrow();
  await call("changeSet", { change: "enable", origin: "org" });
  expect(await installed()).toContain("release-notes");
  await call("changeSet", { change: "remove", origin: "org" });
  await expect(installed()).rejects.toThrow();

  // Documents are read here, and listed at session start or not.
  const {
    documents: [document],
    problems,
  } = await call("knowledgeList", {});

  expect(problems).toStrictEqual([]);
  expect(await call("knowledgeGet", { name: document!.name })).toHaveProperty(
    "version.content.markdown",
  );

  await call("setKnowledge", { enabled: false });
  expect((await call("state", {})).knowledge).toBe(false);
  expect((await readSettings(server.home))?.knowledge).toBe(false);
  expect((await call("sync", {})).events).not.toContainEqual(
    expect.objectContaining({ kind: "knowledge", action: "installed" }),
  );
});

test("a name a coding tool already uses is asked about on the page, never in the terminal", async (t) => {
  const m = await machine(t);
  const own = { mcpServers: { railway: { command: "their-railway" } } };
  await m.write(join(m.home, ".cursor/mcp.json"), JSON.stringify(own));
  const cursor = async () =>
    JSON.parse(await m.read(".cursor/mcp.json")) as typeof own;

  // As in a real terminal, where a sync's prompts are on.
  const call = await openUi(t, {
    home: m.home,
    env: { ...m.env, CI: "" },
    interactive: true,
  });

  await call("addMcp", {
    json: JSON.stringify({ railway: { command: "barndog-railway" } }),
  });

  const { events } = await call("changeHarnesses", {
    change: "enable",
    harnesses: ["cursor"],
  });

  expect(events).toContainEqual(
    expect.objectContaining({
      type: "foreign",
      name: "railway",
      places: [expect.objectContaining({ harness: "cursor" })],
      keptIn: ["claude"],
    }),
  );

  expect(await cursor()).toStrictEqual(own);

  const { assets } = await call("state", {});
  const railway = assets.find((asset) => asset.name === "railway");
  assert(railway, "railway isn't listed");
  expect(railway.state).toBe("clash");

  await call("setAside", {
    asset: {
      id: railway.id,
      kind: "mcp",
      name: railway.name,
      origin: railway.origin,
    },
    name: "railway",
    harnesses: ["cursor"],
  });

  expect((await cursor()).mcpServers.railway.command).toBe("barndog-railway");
  const [original] = await call("listRestorable", {});
  expect(original).toMatchObject({ key: "mcp/railway", replacedBy: "local" });

  await call("restoreOriginal", { name: "mcp/railway" });
  expect(await cursor()).toStrictEqual(own);
  expect(await call("listRestorable", {})).toStrictEqual([]);
});
