import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { assert, expect, test, type TestContext } from "vitest";

import { selectionState } from "../config/environment.js";
import { readSettings } from "../config/settings.js";
import type {
  ForeignChoice,
  ForeignClash,
  ForeignResolver,
} from "../features/environment/foreign-names.js";
import type { SyncEvent } from "../features/environment/events.js";
import { synchronize } from "../features/environment/sync.js";
import type { Harness } from "../harnesses/registry.js";
import { foreignChecks } from "../features/doctor/grouped.js";
import { inventory } from "../features/inventory/index.js";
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
function answer(choice: ForeignChoice) {
  const asked: ForeignClash[] = [];
  const resolver: ForeignResolver = async (clash) => {
    asked.push(clash);

    return choice;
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
  const { asked, resolver } = answer("rename-incoming");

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

test("when you also have the renamed name, renaming isn't offered and BarnDog's copy is skipped", async (t) => {
  const { home, runtime } = await machine(t);
  const [first] = await synchronize(undefined, runtime);
  assert(first?.type === "foreign" && first.rename);
  await write(
    home,
    `.claude/skills/${first.rename}/SKILL.md`,
    skill(first.rename, "Also mine."),
  );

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

  // A prompt that answers rename anyway gets a skip, saved like any other.
  const { asked, resolver } = answer("rename-incoming");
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

  const { asked, resolver } = answer("rename-incoming");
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
  const event: SyncEvent = {
    type: "foreign",
    kind: "mcp",
    name: "docs",
    origin: "org",
    places: [{ harness: "claude", location: "/home/test/.claude.json" }],
    keys: ["claude/mcp/docs"],
  };

  expect(
    foreignChecks([event, { ...event, rename: "org-acme-docs" }]),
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
        "org docs is skipped: you already have an MCP server with that name in /home/test/.claude.json.",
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

  expect(stripVTControlCharacters(lines.join("\n"))).toContain(
    "Nothing was adopted",
  );
});
