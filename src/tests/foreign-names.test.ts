import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { assert, expect, test, type TestContext } from "vitest";

import { selectionState, withSelection } from "../config/environment.js";
import { readSettings, saveSettings } from "../config/settings.js";
import type {
  ForeignChoice,
  ForeignClash,
  ForeignResolver,
} from "../features/environment/foreign-names.js";
import { adoptNative } from "../features/adoption/adopt.js";
import { undoAdoption } from "../features/adoption/undo.js";
import { listAdoptions } from "../features/adoption/record.js";
import {
  listRestorable,
  restoreOriginal,
} from "../features/adoption/restorable.js";
import {
  setAside,
  type SetAsideTarget,
} from "../features/adoption/set-aside.js";
import { uninstall } from "../features/uninstall/index.js";
import { uninstallSurvey } from "../features/uninstall/survey.js";
import { directoryLinkType } from "../platform.js";
import type { RuntimeContext } from "../runtime.js";
import { setAsideAfterSync } from "../ui/restore.js";
import type {
  ForeignEvent,
  SyncEvent,
} from "../features/environment/events.js";
import { synchronize } from "../features/environment/sync.js";
import type { Harness } from "../harnesses/registry.js";
import { CliError } from "../errors.js";
import { foreignChecks } from "../features/doctor/grouped.js";
import { inventory } from "../features/inventory/index.js";
import { createProgram } from "../program.js";
import { adoptAfterSync } from "../ui/adopt.js";
import { renderSyncOutput } from "../ui/output.js";
import { runSetup } from "../ui/onboarding.js";
import { testRuntime } from "./runtime.js";

async function temp(t: TestContext) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "barndog-foreign-")),
  );

  t.onTestFinished(() => rm(root, { recursive: true, force: true }));

  return root;
}

async function write(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

const skill = (name: string, body = "Do the thing.") =>
  `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`;

const mcp =
  "transport: stdio\ncommand: d\nargs: []\nenvironment: {}\ndescription: Docs\nauthentication: none\n";

/** A machine set up with a local folder holding a Skill `notes`, and Claude's own `notes`. */
async function machine(
  t: TestContext,
  harnesses: Harness[] = ["claude", "cursor"],
) {
  const home = await temp(t);
  await runSetup({
    runtime: testRuntime(home),
    local: true,
    restart: true,
    interactive: true,
    detected: [],
    write: () => {},
    confirmRestart: async () => true,
    confirmApply: async () => true,
    choose: async () => harnesses,
  });

  const settings = await readSettings(home);
  assert(settings?.localWorkspace);
  const folder = settings.localWorkspace.path;
  await write(folder, "org/skills/notes/SKILL.md", skill("notes", "Shared."));
  await write(home, ".claude/skills/notes/SKILL.md", skill("notes", "Mine."));

  return { home, folder, runtime: testRuntime(home) };
}

/** Answers every clash with `choice` and records what it was asked. */
/** Records each clash and answers it; `rename` takes the suggested name. */
function answer(choice: ForeignChoice | "rename") {
  const asked: ForeignClash[] = [];
  const resolver: ForeignResolver = async (clash) => {
    asked.push(clash);

    return choice === "rename"
      ? { rename: "incoming", as: clash.rename ?? "" }
      : choice;
  };

  return { asked, resolver };
}

const never: ForeignResolver = async (clash) => {
  throw new Error(`Asked again about ${clash.name}`);
};

/** The assets `config.yaml` disables. */
async function disabled(home: string) {
  const settings = await readSettings(home);
  assert(settings);

  return selectionState(settings).disabledAssetIds;
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

test("without a terminal, BarnDog's copy is skipped for the run and yours stays", async (t) => {
  const { home, runtime } = await machine(t);

  const events = await synchronize(undefined, runtime);

  const mine = join(home, ".claude/skills/notes");
  expect(events).toContainEqual({
    type: "foreign",
    kind: "skill",
    name: "notes",
    origin: expect.any(String),
    places: [{ harness: "claude", location: mine }],
    keptIn: [],
    keys: ["claude/skill/notes"],
    rename: expect.stringMatching(/-notes$/),
  });

  expect(await readFile(join(mine, "SKILL.md"), "utf8")).toMatch(/Mine/);
  // One copy goes everywhere, so it waits in every tool, not only the one with the clash.
  expect(await exists(join(home, ".cursor/skills/notes"))).toBe(false);
  expect(await disabled(home)).toStrictEqual([]);
});

test("listing shows BarnDog's skipped copy as a clash, not as waiting to install", async (t) => {
  const { runtime } = await machine(t);
  await synchronize(undefined, runtime);

  const { items } = await inventory(runtime);
  expect(
    items.find((item) => item.kind === "skill" && item.name === "notes")?.state,
  ).toBe("clash");
});

test("renaming installs BarnDog's copy under the new name everywhere and saves it", async (t) => {
  const { home, runtime } = await machine(t);
  const { asked, resolver } = answer("rename");

  await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  const [clash] = asked;
  assert(clash?.rename);
  expect(clash.places).toStrictEqual([
    { harness: "claude", location: join(home, ".claude/skills/notes") },
  ]);

  for (const root of [".claude/skills", ".cursor/skills"]) {
    expect(
      await readFile(join(home, root, clash.rename, "SKILL.md"), "utf8"),
    ).toMatch(/Shared/);
  }

  expect(
    await readFile(join(home, ".claude/skills/notes/SKILL.md"), "utf8"),
  ).toMatch(/Mine/);

  expect((await readSettings(home))?.localNames).toStrictEqual({
    [clash.asset.id]: clash.rename,
  });

  await synchronize(undefined, runtime, undefined, { resolveForeign: never });

  // Once yours is gone, BarnDog's takes the plain name back.
  await rm(join(home, ".claude/skills/notes"), { recursive: true });
  await synchronize(undefined, runtime, undefined, { resolveForeign: never });
  expect(
    await readFile(join(home, ".claude/skills/notes/SKILL.md"), "utf8"),
  ).toMatch(/Shared/);

  expect(await exists(join(home, ".claude/skills", clash.rename))).toBe(false);
  expect((await readSettings(home))?.localNames).toBeUndefined();
});

test("a suggested name you also have gives way to a longer one, then to none", async (t) => {
  const { home, runtime } = await machine(t);
  const [first] = await synchronize(undefined, runtime);
  assert(first?.type === "foreign");
  expect(first.rename).toBe("local-notes");
  const alsoMine = (name: string) =>
    write(home, `.claude/skills/${name}/SKILL.md`, skill(name, "Also mine."));

  await alsoMine("local-notes");
  const [second] = await synchronize(undefined, runtime);
  assert(second?.type === "foreign" && second.rename);
  expect(second.rename).not.toBe("local-notes");
  await alsoMine(second.rename);

  // Without a terminal, the fix names only adopting.
  const events = await synchronize(undefined, runtime);
  const event = events.find((item) => item.type === "foreign");
  assert(event);
  expect(event.rename).toBeUndefined();

  const text = stripVTControlCharacters(
    renderSyncOutput(events, runtime).join("\n"),
  );

  expect(text).toContain("barndog adopt --only claude/skill/notes");
  expect(text).not.toContain("rename notes");

  // A resolver that answers with no usable name gets a skip, saved like any other.
  const { asked, resolver } = answer("rename");
  await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  expect(asked[0]?.rename).toBeUndefined();
  expect(await exists(join(home, ".cursor/skills/notes"))).toBe(false);
  expect(await disabled(home)).toStrictEqual([asked[0]?.asset.id]);
});

test("skipping disables BarnDog's copy for good", async (t) => {
  const { home, runtime } = await machine(t);
  const { asked, resolver } = answer("skip-incoming");

  await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  expect(await disabled(home)).toStrictEqual([asked[0]?.asset.id]);
  expect(await exists(join(home, ".cursor/skills/notes"))).toBe(false);

  await synchronize(undefined, runtime, undefined, { resolveForeign: never });
});

test("choosing to adopt leaves BarnDog's copy out of this run only", async (t) => {
  const { home, runtime } = await machine(t);
  const { resolver } = answer("adopt-existing");

  const events = await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  expect(events.filter((event) => event.type === "foreign")).toStrictEqual([]);
  expect(await exists(join(home, ".cursor/skills/notes"))).toBe(false);
  expect(await disabled(home)).toStrictEqual([]);
  expect((await readSettings(home))?.localNames).toBeUndefined();

  // Nothing was saved, so the next sync asks again.
  const again = answer("skip-incoming");
  await synchronize(undefined, runtime, undefined, {
    resolveForeign: again.resolver,
  });

  expect(again.asked).toHaveLength(1);
});

test("an MCP server of yours with the same name keeps its entry beside BarnDog's renamed one", async (t) => {
  const { home, folder, runtime } = await machine(t, ["claude"]);
  await rm(join(home, ".claude/skills/notes"), { recursive: true });
  await write(folder, "org/mcp/docs.yaml", mcp);
  const claudeFile = join(home, ".claude.json");
  await write(
    home,
    ".claude.json",
    JSON.stringify({ mcpServers: { docs: { command: "mine" } } }),
  );

  const { asked, resolver } = answer("rename");
  await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  const [clash] = asked;
  assert(clash?.rename);
  expect(clash).toMatchObject({
    kind: "mcp",
    name: "docs",
    places: [{ harness: "claude", location: claudeFile }],
    keys: ["claude/mcp/docs"],
  });

  const servers = (
    JSON.parse(await readFile(claudeFile, "utf8")) as {
      mcpServers: Record<string, { command: string }>;
    }
  ).mcpServers;

  expect(servers.docs).toStrictEqual({ command: "mine" });
  expect(servers[clash.rename]?.command).toBe("d");
});

test("sync output says what was skipped and how to settle it", () => {
  const event: SyncEvent = {
    type: "foreign",
    kind: "skill",
    name: "apple-design",
    origin: "org",
    places: [
      { harness: "claude", location: "/home/test/.claude/skills/apple-design" },
    ],
    keptIn: [],
    keys: ["claude/skill/apple-design"],
    rename: "org-acme-apple-design",
  };

  const text = stripVTControlCharacters(
    renderSyncOutput([event], testRuntime("/home/test")).join("\n"),
  );

  // Paths show with the platform's own separator, as displayPath() writes them.
  const shown = ["~", ".claude", "skills", "apple-design"].join(sep);
  expect(text).toContain(
    `Skill apple-design from org was skipped: you already have one with that name in ${shown}.`,
  );

  expect(text).toContain(
    "barndog skills rename apple-design --origin org --as org-acme-apple-design",
  );

  expect(text).toContain("barndog adopt --only claude/skill/apple-design");
});

test("doctor names each skipped copy with the command that settles it", () => {
  const event: ForeignEvent = {
    type: "foreign",
    kind: "mcp",
    name: "docs",
    origin: "org",
    places: [{ harness: "claude", location: "/home/test/.claude.json" }],
    keptIn: [],
    keys: ["claude/mcp/docs"],
  };

  expect(
    foreignChecks([
      event,
      { ...event, keptIn: ["cursor"], rename: "org-acme-docs" },
    ]),
  ).toStrictEqual([
    {
      name: "Name clash",
      status: "warn",
      detail:
        "org docs is skipped: you already have an MCP server with that name in /home/test/.claude.json.",
      fix: "barndog adopt --only claude/mcp/docs",
    },
    {
      name: "Name clash",
      status: "warn",
      detail:
        "org docs is skipped: you already have an MCP server with that name in /home/test/.claude.json. It stays in Cursor.",
      fix: "barndog mcp rename docs --origin org --as org-acme-docs",
    },
  ]);
});

test("adopting after the sync adopts only what is still there to adopt", async () => {
  const adopted: (readonly string[])[] = [];
  const lines: string[] = [];
  const native = (keys: string[]) => ({
    assets: keys.map((key) => {
      const [harness = "claude", kind = "skill", name = ""] = key.split("/");

      return {
        key,
        harness: harness as Harness,
        kind: kind as "skill",
        name,
        description: "",
        location: `/home/test/.claude/skills/${name}`,
        sameName: [],
        identical: true,
        notes: [],
        values: [],
        queryParameters: [],
      };
    }),
    skipped: [],
  });

  await adoptAfterSync(["claude/skill/notes", "claude/skill/gone"], {
    scanNative: async () => native(["claude/skill/notes"]),
    adoptNative: async (keys) => {
      adopted.push(keys);

      return {
        id: "a1",
        adopted: [],
        replaced: [{ id: "o1", kind: "skill", name: "notes", origin: "org" }],
        backup: "/home/test/.barndog/adoptions/a1",
        notes: [],
        signIn: [],
        values: [],
        events: [],
        canShare: false,
      };
    },
    write: (line) => lines.push(line),
    runtime: testRuntime("/home/test"),
  });

  expect(adopted).toStrictEqual([["claude/skill/notes"]]);
  expect(stripVTControlCharacters(lines.join("\n"))).toContain(
    "barndog skills enable notes --origin org",
  );

  await adoptAfterSync(["claude/skill/gone"], {
    scanNative: async () => native([]),
    adoptNative: async () => {
      throw new Error("Nothing should be adopted");
    },
    write: (line) => lines.push(line),
    runtime: testRuntime("/home/test"),
  });

  lines.length = 0;
  await adoptAfterSync(["claude/skill/notes"], {
    scanNative: async () => {
      throw new Error("scan failed");
    },
    adoptNative: async () => {
      throw new Error("Nothing should be adopted");
    },
    write: (line) => lines.push(line),
    runtime: testRuntime("/home/test"),
  });

  expect(stripVTControlCharacters(lines.join("\n"))).toBe(
    [
      "! Nothing was adopted: scan failed",
      "Fix: barndog adopt --only claude/skill/notes",
    ].join("\n"),
  );

  // A failure that names its own fix is better than trying the same again.
  lines.length = 0;
  await adoptAfterSync(["claude/skill/notes"], {
    scanNative: async () => {
      throw new CliError(
        "An earlier adoption didn't finish. Undo it before adopting more.",
        "barndog adopt undo a0",
      );
    },
    adoptNative: async () => {
      throw new Error("Nothing should be adopted");
    },
    write: (line) => lines.push(line),
    runtime: testRuntime("/home/test"),
  });

  expect(stripVTControlCharacters(lines.join("\n"))).toContain(
    "Fix: barndog adopt undo a0",
  );
});

/** A Git workspace whose org has a Skill `notes`. */
async function gitMachine(
  t: TestContext,
  harnesses: Harness[] = ["claude", "cursor"],
) {
  const root = await temp(t);
  const home = join(root, "home");
  const repo = join(root, "repo");
  const runtime = testRuntime(home);
  const commit = () => {
    for (const args of [
      ["add", "."],
      ["commit", "-qm", "Update"],
    ]) {
      execFileSync("git", [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        ...args,
      ]);
    }
  };

  await write(
    repo,
    "barndog.yaml",
    "version: 1\nworkspaceId: 11111111-1111-4111-8111-111111111111\nname: Acme\n",
  );

  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  commit();
  await runSetup({
    runtime,
    repo,
    restart: true,
    interactive: true,
    browser: false,
    detected: [],
    write: () => {},
    confirmRestart: async () => true,
    confirmApply: async () => true,
    choose: async () => harnesses,
    chooseEnvironment: async (choices) => ({
      subscriptions: choices.scopes.flatMap(({ type, id }) =>
        type === "dev"
          ? []
          : [{ scope: { type, id }, mode: "all" as const, enabled: true }],
      ),
      individualAssetIds: [],
      excludedAssetIds: [],
      disabledAssetIds: [],
    }),
  });

  await write(repo, "org/skills/notes/SKILL.md", skill("notes", "Shared."));
  commit();

  return { home, repo, runtime, commit };
}

/** What each tool's Skill `name` says: `Mine`, `Shared`, or nothing when it has none. */
async function contents(home: string, name = "notes") {
  const read = async (tool: string) =>
    /(\w+)\.\n$/.exec(
      await readFile(
        join(home, tool, "skills", name, "SKILL.md"),
        "utf8",
      ).catch(() => ""),
    )?.[1];

  return { claude: await read(".claude"), cursor: await read(".cursor") };
}

const mine = (home: string, tool = ".claude", body = "Mine.") =>
  write(home, `${tool}/skills/notes/SKILL.md`, skill("notes", body));

/** Adds a coding tool to the ones BarnDog installs into, as `harnesses enable` saves it. */
async function manage(home: string, harnesses: Harness[]) {
  const settings = await readSettings(home);
  assert(settings);
  await saveSettings({ ...settings, harnesses }, home);
}

const fresh = { refresh: "always" } as const;

const foreignEvents = (events: readonly SyncEvent[]) =>
  events.filter((event) => event.type === "foreign");

test("a clash in one tool leaves BarnDog's copy working, and up to date, in the others", async (t) => {
  const { home, repo, runtime, commit } = await gitMachine(t, ["claude"]);
  await write(repo, "org/mcp/docs.yaml", mcp);
  commit();
  await synchronize(undefined, runtime, undefined, fresh);

  await mine(home, ".cursor");
  await write(
    home,
    ".cursor/mcp.json",
    JSON.stringify({ mcpServers: { docs: { command: "mine" } } }),
  );

  await manage(home, ["claude", "cursor"]);
  await write(repo, "org/skills/notes/SKILL.md", skill("notes", "Newer."));
  commit();
  const events = await synchronize(undefined, runtime, undefined, fresh);

  expect(await contents(home)).toStrictEqual({
    claude: "Newer",
    cursor: "Mine",
  });

  expect(await readFile(join(home, ".claude.json"), "utf8")).toContain(
    '"docs"',
  );

  const skipped = foreignEvents(events);
  expect(skipped).toHaveLength(2);
  for (const event of skipped) {
    expect(event).toMatchObject({
      places: [{ harness: "cursor" }],
      keptIn: ["claude"],
    });
  }

  expect(
    stripVTControlCharacters(renderSyncOutput(events, runtime).join("\n")),
  ).toContain("It stays in Claude Code.");

  const { items } = await inventory(runtime);
  expect(items.map((item) => [item.state, item.harnesses])).toStrictEqual([
    ["clash", ["claude"]],
    ["clash", ["claude"]],
  ]);

  // Turning it down is a choice about the asset, so it leaves every tool.
  await synchronize(undefined, runtime, undefined, {
    resolveForeign: answer("skip-incoming").resolver,
  });

  expect(await contents(home)).toStrictEqual({
    claude: undefined,
    cursor: "Mine",
  });
});

test("your own folder in place of BarnDog's link is yours, and is settled like any other clash", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await synchronize(undefined, runtime, undefined, fresh);
  await rm(join(home, ".claude/skills/notes"));
  await mine(home);

  expect((await inventory(runtime)).items[0]).toMatchObject({
    state: "clash",
    harnesses: ["cursor"],
  });

  const events = await synchronize(undefined, runtime);
  expect(foreignEvents(events)).toMatchObject([
    { places: [{ harness: "claude" }], keptIn: ["cursor"] },
  ]);

  const { asked, resolver } = answer("rename");
  await synchronize(undefined, runtime, undefined, {
    resolveForeign: resolver,
  });

  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: undefined,
  });

  assert(asked[0]?.rename);
  expect(await contents(home, asked[0].rename)).toStrictEqual({
    claude: "Shared",
    cursor: "Shared",
  });
});

test("adopting takes a folder that replaced BarnDog's link", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await synchronize(undefined, runtime, undefined, fresh);
  await rm(join(home, ".claude/skills/notes"));
  await mine(home);

  const { id, replaced } = await adoptNative(
    ["claude/skill/notes"],
    [],
    runtime,
  );

  expect(replaced).toMatchObject([
    { kind: "skill", name: "notes", origin: "org" },
  ]);

  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Mine",
  });

  await undoAdoption({ id }, runtime);
  expect(await contents(home)).toMatchObject({ claude: "Mine" });
  expect(await disabled(home)).toStrictEqual([]);
});

test("a copy turned down in BarnDog's own clash isn't asked about again", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  // Adopting creates the local folder, whose own notes then clashes with the org's.
  await write(home, ".cursor/skills/other/SKILL.md", skill("other"));
  await synchronize(undefined, runtime, undefined, fresh);
  await adoptNative(["cursor/skill/other"], [], runtime);
  const folder = (await readSettings(home))?.localWorkspace?.path;
  assert(folder);
  await write(folder, "org/skills/notes/SKILL.md", skill("notes", "Local."));

  const { asked, resolver } = answer("skip-incoming");
  const clashes: string[] = [];
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
    resolveClash: async ({ incoming }) => {
      clashes.push(incoming.origin.type);

      return "skip-incoming";
    },
  });

  expect(clashes).toStrictEqual(["org"]);
  expect(asked.map((clash) => clash.asset.origin.slug)).toStrictEqual([
    "local",
  ]);
});

test("adopting yours disables the workspace's copy, and undoing brings both back", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  const { asked, resolver } = answer("adopt-existing");
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
  });

  const { id, events, replaced } = await adoptNative(
    ["claude/skill/notes"],
    [],
    runtime,
  );

  expect(replaced).toStrictEqual([
    { id: asked[0]?.asset.id, kind: "skill", name: "notes", origin: "org" },
  ]);

  expect(await disabled(home)).toStrictEqual([asked[0]?.asset.id]);
  expect(events.filter((event) => event.type === "clash")).toStrictEqual([]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Mine",
  });

  // It's settled, so later syncs neither ask nor warn.
  const later = await synchronize(undefined, runtime, undefined, {
    resolveClash: async () => {
      throw new Error("Asked again");
    },
    resolveForeign: never,
  });

  expect(later.filter((event) => event.type === "clash")).toStrictEqual([]);

  await undoAdoption({ id }, runtime);
  expect(await disabled(home)).toStrictEqual([]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: undefined,
  });

  expect((await lstat(join(home, ".claude/skills/notes"))).isDirectory()).toBe(
    true,
  );
});

test("undoing puts yours back even after you replaced it with the workspace's copy", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  const { id } = await adoptNative(["claude/skill/notes"], [], runtime);

  const settings = await readSettings(home);
  assert(settings);
  await saveSettings(
    withSelection(settings, {
      ...selectionState(settings),
      disabledAssetIds: [],
    }),
    home,
  );

  await synchronize(undefined, runtime, undefined, {
    resolveClash: async () => "replace-installed",
  });

  expect(await contents(home)).toStrictEqual({
    claude: "Shared",
    cursor: "Shared",
  });

  await undoAdoption({ id }, runtime);
  // The org's leaves only the place yours goes back to.
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Shared",
  });
});

test("renaming the workspace's copy first keeps both when you adopt yours, and when you undo", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  const { asked, resolver } = answer("rename");
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
  });

  const rename = asked[0]?.rename;
  assert(rename);
  const { id, replaced } = await adoptNative(
    ["claude/skill/notes"],
    [],
    runtime,
  );

  expect(replaced).toStrictEqual([]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Mine",
  });

  const both = { claude: "Shared", cursor: "Shared" };
  expect(await contents(home, rename)).toStrictEqual(both);

  await undoAdoption({ id }, runtime);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: undefined,
  });

  expect(await contents(home, rename)).toStrictEqual(both);
});

test("undoing puts an MCP server back where the workspace's took its place", async (t) => {
  const { home, repo, runtime, commit } = await gitMachine(t, ["claude"]);
  await write(repo, "org/mcp/docs.yaml", mcp);
  commit();
  const file = join(home, ".claude.json");
  const own = { mcpServers: { docs: { command: "mine" } } };
  await write(home, ".claude.json", JSON.stringify(own));
  await synchronize(undefined, runtime, undefined, fresh);
  const { id, replaced } = await adoptNative(["claude/mcp/docs"], [], runtime);
  expect(replaced).toMatchObject([
    { kind: "mcp", name: "docs", origin: "org" },
  ]);

  await undoAdoption({ id }, runtime);
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject(own);
  expect(await disabled(home)).toStrictEqual([]);
});

test("an adoption that fails leaves the workspace's copy enabled and yours in place", async (t) => {
  const { home, repo, runtime } = await gitMachine(t);
  await mine(home);
  await synchronize(undefined, runtime, undefined, fresh);
  // Without the repository the adoption's own sync can't run.
  await rm(join(home, ".barndog/git"), { recursive: true });
  await rm(repo, { recursive: true });

  await expect(
    adoptNative(["claude/skill/notes"], [], runtime),
  ).rejects.toThrow();

  expect(await disabled(home)).toStrictEqual([]);
  expect(await contents(home)).toMatchObject({ claude: "Mine" });
});

test("barndog adopt says which workspace asset it disabled, with a command that enables it", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  await synchronize(undefined, runtime, undefined, fresh);
  const run = async (args: string[]) => {
    const lines: string[] = [];
    await createProgram({
      runtime,
      interactive: false,
      write: (line) => lines.push(line),
    }).parseAsync(args, { from: "user" });

    return stripVTControlCharacters(lines.join("\n"));
  };

  expect(await run(["adopt", "--only", "claude/skill/notes"])).toContain(
    [
      "! Skill notes from org is disabled, because yours has its name now.",
      "  To bring it back: barndog skills enable notes --origin org",
    ].join("\n"),
  );

  await run(["skills", "enable", "notes", "--origin", "org"]);
  expect(await disabled(home)).toStrictEqual([]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Mine",
  });
});

/** Chooses the workspace's `name` over the developer's own, as the prompt does once its sync is done. */
async function useWorkspace(
  runtime: RuntimeContext,
  options: { kind?: "skill" | "mcp"; name?: string } = {},
) {
  const { kind = "skill", name = "notes" } = options;
  const { asked, resolver } = answer("set-aside-existing");
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
  });

  const clash = asked.find((item) => item.kind === kind && item.name === name);
  assert(clash);

  return setAside(
    {
      asset: {
        id: clash.asset.id,
        kind,
        name: clash.asset.name,
        origin: "org",
      },
      name,
      harnesses: clash.places.map((place) => place.harness),
    },
    runtime,
  );
}

test("using the workspace's copy sets every version of yours aside, and restoring brings them back", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  await mine(home, ".cursor", "Other.");

  const { setAside: moved } = await useWorkspace(runtime);
  expect(moved.map((item) => item.key)).toStrictEqual([
    "claude/skill/notes",
    "cursor/skill/notes",
  ]);

  const shared = { claude: "Shared", cursor: "Shared" };
  expect(await contents(home)).toStrictEqual(shared);
  // It isn't an adoption, so the adopt commands don't show or undo it.
  expect(await listAdoptions(home)).toStrictEqual([]);
  await expect(undoAdoption({}, runtime)).rejects.toThrow("nothing to undo");
  expect(await listRestorable(home)).toMatchObject([
    {
      key: "skill/notes",
      harnesses: ["claude", "cursor"],
      replacedBy: "org",
    },
  ]);

  const { restored, disabled: off } = await restoreOriginal(
    { name: "notes" },
    runtime,
  );

  expect(restored).toHaveLength(2);
  expect(off).toMatchObject([{ kind: "skill", name: "notes", origin: "org" }]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Other",
  });

  expect(await disabled(home)).toStrictEqual([off[0]?.id]);
  expect(await listRestorable(home)).toStrictEqual([]);

  // Nothing is left to ask about.
  await synchronize(undefined, runtime, undefined, { resolveForeign: never });
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: "Other",
  });
});

test("a file or link in the Skill's place is set aside and restored as it was", async (t) => {
  const { home, runtime } = await gitMachine(t);
  const target = join(home, "elsewhere");
  await mkdir(target);
  await mkdir(join(home, ".claude/skills"), { recursive: true });
  await symlink(
    target,
    join(home, ".claude/skills/notes"),
    directoryLinkType(process.platform),
  );

  await write(home, ".cursor/skills/notes", "just a file");
  await useWorkspace(runtime);
  expect(await contents(home)).toStrictEqual({
    claude: "Shared",
    cursor: "Shared",
  });

  await restoreOriginal({ name: "skill/notes" }, runtime);
  expect(await realpath(join(home, ".claude/skills/notes"))).toBe(target);
  expect(await readFile(join(home, ".cursor/skills/notes"), "utf8")).toBe(
    "just a file",
  );
});

test("an MCP server is set aside from its settings file and restored there", async (t) => {
  const { home, repo, runtime, commit } = await gitMachine(t, ["claude"]);
  await write(repo, "org/mcp/docs.yaml", mcp);
  commit();
  const own = { theme: "dark", mcpServers: { docs: { command: "mine" } } };
  await write(home, ".claude.json", JSON.stringify(own));
  const read = async () =>
    JSON.parse(await readFile(join(home, ".claude.json"), "utf8")) as unknown;

  await useWorkspace(runtime, { kind: "mcp", name: "docs" });
  expect(await read()).not.toMatchObject(own);
  expect(await read()).toMatchObject({
    theme: "dark",
    mcpServers: { docs: {} },
  });

  await restoreOriginal({ name: "docs" }, runtime);
  expect(await read()).toStrictEqual(own);
});

test("setting yours aside puts it back when the workspace's can't install", async (t) => {
  const { home, repo, runtime } = await gitMachine(t);
  await mine(home);
  const { asked, resolver } = answer("set-aside-existing");
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
  });

  const target: SetAsideTarget = {
    asset: {
      id: asked[0]?.asset.id ?? "",
      kind: "skill",
      name: "notes",
      origin: "org",
    },
    name: "notes",
    harnesses: ["claude"],
  };

  // Disabled since, so the sync leaves its place empty.
  const settings = await readSettings(home);
  assert(settings);
  await saveSettings(
    withSelection(settings, {
      ...selectionState(settings),
      disabledAssetIds: [target.asset.id],
    }),
    home,
  );

  await expect(setAside(target, runtime)).rejects.toThrow("yours was put back");
  expect(await contents(home)).toMatchObject({ claude: "Mine" });

  await rm(join(home, ".barndog/git"), { recursive: true });
  await rm(repo, { recursive: true });
  await expect(setAside(target, runtime)).rejects.toThrow();
  expect(await contents(home)).toMatchObject({ claude: "Mine" });
  expect(await listRestorable(home)).toStrictEqual([]);
});

test("when yours is gone by then, the workspace's just installs", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  const { asked, resolver } = answer("set-aside-existing");
  await synchronize(undefined, runtime, undefined, {
    ...fresh,
    resolveForeign: resolver,
  });

  await rm(join(home, ".claude/skills/notes"), { recursive: true });
  const id = asked[0]?.asset.id ?? "";
  const result = await setAside(
    {
      asset: { id, kind: "skill", name: "notes", origin: "org" },
      name: "notes",
      harnesses: ["claude"],
    },
    runtime,
  );

  expect(result.setAside).toStrictEqual([]);
  expect(await contents(home)).toStrictEqual({
    claude: "Shared",
    cursor: "Shared",
  });
});

test("restoring an adopted asset leaves the workspace's disabled, and keeps your edits unless forced", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  await synchronize(undefined, runtime, undefined, fresh);
  await adoptNative(["claude/skill/notes"], [], runtime);
  const folder = (await readSettings(home))?.localWorkspace?.path;
  assert(folder);
  await write(folder, "org/skills/notes/SKILL.md", skill("notes", "Edited."));

  await expect(restoreOriginal({ name: "notes" }, runtime)).rejects.toThrow(
    "would lose those changes",
  );

  const { disabled: off } = await restoreOriginal(
    { name: "notes", force: true },
    runtime,
  );

  expect(off).toMatchObject([{ name: "notes", origin: "org" }]);
  expect(await disabled(home)).toStrictEqual([off[0]?.id]);
  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: undefined,
  });

  await expect(restoreOriginal({ name: "notes" }, runtime)).rejects.toThrow(
    "no original named notes",
  );
});

test("restore asks for the kind when a Skill and an MCP server share a name", async (t) => {
  const { home, repo, runtime, commit } = await gitMachine(t, ["claude"]);
  await write(repo, "org/mcp/notes.yaml", mcp.replaceAll("docs", "notes"));
  commit();
  await mine(home);
  await write(
    home,
    ".claude.json",
    JSON.stringify({ mcpServers: { notes: { command: "mine" } } }),
  );

  await useWorkspace(runtime);
  await useWorkspace(runtime, { kind: "mcp" });
  await expect(restoreOriginal({ name: "notes" }, runtime)).rejects.toThrow(
    "mcp/notes, skill/notes",
  );

  const { restored } = await restoreOriginal({ name: "skill/notes" }, runtime);
  expect(restored.map((item) => item.key)).toStrictEqual([
    "claude/skill/notes",
  ]);
});

test("uninstall never deletes the only copy of what was set aside", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  await useWorkspace(runtime);
  const base = { restore: [], keepWorkspace: false };

  const { keptBackups } = await uninstall(
    { ...base, keepSetup: true },
    runtime,
  );

  expect(await contents(home)).toStrictEqual({
    claude: "Shared",
    cursor: "Shared",
  });

  expect(keptBackups).toHaveLength(1);
  expect(await readdir(join(home, ".barndog"))).toStrictEqual(["adoptions"]);
  expect(
    await readFile(
      join(keptBackups[0] ?? "", "skills/claude/notes/SKILL.md"),
      "utf8",
    ),
  ).toContain("Mine.");
});

test("uninstall --remove-all puts what was set aside back", async (t) => {
  const { home, runtime } = await gitMachine(t);
  await mine(home);
  await useWorkspace(runtime);
  const survey = await uninstallSurvey(runtime);
  await uninstall(
    {
      keepSetup: false,
      restore: survey.adopted.map((item) => item.key),
      keepWorkspace: false,
    },
    runtime,
  );

  expect(await contents(home)).toStrictEqual({
    claude: "Mine",
    cursor: undefined,
  });

  expect(await readdir(home)).not.toContain(".barndog");
});

test("barndog restore lists what can come back, and says what it did", async (t) => {
  const { home, runtime } = await gitMachine(t);
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    await createProgram({
      runtime,
      interactive: false,
      write: (line) => lines.push(line),
    }).parseAsync(["restore", ...args], { from: "user" });

    return stripVTControlCharacters(lines.join("\n"));
  };

  expect(await run()).toBe("BarnDog has no originals of yours to restore.");
  await mine(home);
  await useWorkspace(runtime);

  expect(await run()).toMatch(
    /notes +Skill +Claude Code +replaced by org's +\d{4}-\d\d-\d\d/,
  );

  expect(JSON.parse(await run("--json"))).toMatchObject([
    { key: "skill/notes" },
  ]);

  expect(await run("notes")).toBe(
    [
      "✔ Your notes is back in Claude Code.",
      "  notes from org is disabled. To bring it back: barndog skills enable notes --origin org",
    ].join("\n"),
  );
});

test("replacing yours after the sync reports what happened, and a failure with its fix", async () => {
  const lines: string[] = [];
  const target: SetAsideTarget = {
    asset: { id: "o1", kind: "skill", name: "notes", origin: "org" },
    name: "notes",
    harnesses: ["claude"],
  };

  const options = { write: (line: string) => lines.push(line) };
  await setAsideAfterSync([target], {
    ...options,
    setAside: async () => ({
      installed: target.asset,
      setAside: [
        {
          key: "claude/skill/notes",
          harness: "claude",
          kind: "skill",
          name: "notes",
          description: "",
          location: "/home/test/.claude/skills/notes",
          undone: false,
        },
      ],
    }),
  });

  await setAsideAfterSync([target], {
    ...options,
    setAside: async () => {
      throw new CliError("The repository is gone.", "barndog doctor");
    },
  });

  expect(lines.map((line) => stripVTControlCharacters(line))).toStrictEqual([
    "",
    "✔ notes now comes from org in every tool BarnDog manages.",
    "  Yours from Claude Code is backed up. To get it back: barndog restore notes",
    "",
    "! Your notes wasn't replaced: The repository is gone.",
    "Fix: barndog doctor",
  ]);
});
