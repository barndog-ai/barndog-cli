import {
  access,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { expect, test, type TestContext } from "vitest";
import * as contract from "@barndog-ai/api-contract";

import { readSettings } from "../config/settings.js";
import { readState } from "../config/state.js";
import { settleUnavailable } from "../features/environment/unavailable.js";
import { inventory } from "../features/inventory/index.js";
import { takeNotices } from "../features/environment/notices.js";
import {
  updateKeptValues,
  withServerValues,
} from "../features/environment/kept-values.js";
import { renderError } from "../ui/output.js";
import { renderNotices } from "../ui/unavailable.js";
import { cloud, HOOK_ID, ID, MCP_ID, type Cloud } from "./cloud.js";
import { testRuntime } from "./runtime.js";
import { sample } from "./sample.js";

// An asset or set the server stops listing was deleted, or the developer lost
// access to it. Neither may hold up the rest of a sync.

const TEAM_ID = "44444444-4444-4444-8444-444444444444";

const kinds = { [ID]: "skill", [HOOK_ID]: "hook", [MCP_ID]: "mcp" } as const;

type AssetId = keyof typeof kinds;

/** Replaces the server's catalog with these assets, a team set and deletions. */
function offer(
  server: Cloud,
  assetIds: AssetId[],
  rest: { set?: AssetId[]; deletedAssetIds?: string[] } = {},
) {
  const { definition, ...asset } = sample(contract.environmentAssetSchema);
  const version = { id: asset.version?.id, number: asset.version?.number };

  server.respond("GET", "/v1/environment/catalog", {
    assets: assetIds.map((id) => ({
      ...asset,
      id,
      kind: kinds[id],
      ...(id === MCP_ID ? { version, definition } : {}),
    })),
    distributions: rest.set
      ? [
          {
            scope: { type: "team", id: TEAM_ID },
            assets: rest.set.map((assetId) => ({
              assetId,
              mode: "optional",
            })),
          },
        ]
      : [],
    deletedAssetIds: rest.deletedAssetIds,
  });
}

function machine(
  t: TestContext,
  selection: { individual?: AssetId[]; team?: boolean },
) {
  return cloud(t, {
    harnesses: ["claude"],
    environment: {
      subscriptions: selection.team
        ? [
            {
              scope: { type: "team", id: TEAM_ID },
              mode: "optional",
              enabled: true,
            },
          ]
        : [],
      individualAssetIds: selection.individual ?? [],
      excludedAssetIds: [],
      disabledAssetIds: [],
    },
  });
}

async function installedIds(server: Cloud) {
  const { installed, native } = await readState(server.home);

  return [
    ...installed.map((tree) => tree.id),
    ...native.filter((entry) => entry.kind === "mcp").map((entry) => entry.id),
  ].sort();
}

const selected = async (server: Cloud) =>
  (await readSettings(server.home))?.environment?.individualAssetIds;

test("losing access to one asset keeps its version and syncs the rest", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID, MCP_ID] });
  offer(server, [ID, HOOK_ID, MCP_ID]);
  await server.run(["sync"]);
  const before = await readState(server.home);

  offer(server, [HOOK_ID], { deletedAssetIds: [] });
  const output = await server.run(["sync"]);

  expect(output).toContain("no longer shared with you");
  expect(await readState(server.home)).toEqual(before);
  expect(await selected(server)).toEqual([ID, HOOK_ID, MCP_ID]);

  const skill = before.links.find((link) => link.id === ID);
  await access(join(skill?.target ?? "", "SKILL.md"));

  // Access coming back resumes updates without a trace.
  offer(server, [ID, HOOK_ID, MCP_ID]);
  expect(await server.run(["sync"])).not.toContain("no longer shared");
});

test("a server that doesn't list deletions keeps what is missing", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);

  offer(server, []);
  await server.run(["sync"]);

  expect(await installedIds(server)).toEqual([ID]);
});

test("a deleted asset leaves the machine and the selection", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID] });
  offer(server, [ID, HOOK_ID]);
  await server.run(["sync"]);

  offer(server, [HOOK_ID], { deletedAssetIds: [ID] });
  const output = await server.run(["sync"]);

  expect(output).toContain("was deleted from your workspace");
  expect(await installedIds(server)).toEqual([HOOK_ID]);
  expect(await selected(server)).toEqual([HOOK_ID]);
  expect(await server.run(["sync"])).not.toContain("was deleted");
});

test("an asset that was never installed doesn't hold up a new machine", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID] });
  offer(server, [HOOK_ID], { deletedAssetIds: [] });

  const output = await server.run(["sync"]);

  expect(output).toContain("isn't shared with you any more");
  expect(await installedIds(server)).toEqual([HOOK_ID]);
  expect(await selected(server)).toEqual([ID, HOOK_ID]);
});

test("losing a whole set keeps what it installed, except what was deleted", async (t) => {
  const server = await machine(t, { individual: [HOOK_ID], team: true });
  offer(server, [ID, HOOK_ID, MCP_ID], { set: [ID, MCP_ID] });
  await server.run(["sync"]);

  offer(server, [HOOK_ID], { deletedAssetIds: [MCP_ID] });
  const output = await server.run(["sync"]);

  expect(output).toContain(`barndog sets remove team/${TEAM_ID}`);
  expect(await installedIds(server)).toEqual([ID, HOOK_ID].sort());

  await server.run(["sets", "remove", `team/${TEAM_ID}`]);
  expect(await installedIds(server)).toEqual([HOOK_ID]);
});

test("a set that stops offering an asset still removes it", async (t) => {
  const server = await machine(t, { team: true });
  offer(server, [ID, HOOK_ID], { set: [ID, HOOK_ID] });
  await server.run(["sync"]);

  offer(server, [HOOK_ID], { set: [HOOK_ID], deletedAssetIds: [] });
  await server.run(["sync"]);

  expect(await installedIds(server)).toEqual([HOOK_ID]);
});

test("a kept asset can be removed by name", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  const { items } = await inventory(testRuntime(server.home));
  const name = items.find((item) => item.id === ID)?.name ?? "";

  offer(server, [], { deletedAssetIds: [] });
  await server.run(["skills", "remove", name]);

  expect(await installedIds(server)).toEqual([]);
  expect(
    await readFile(join(server.home, ".barndog/config.yaml"), "utf8"),
  ).toContain("individualAssetIds: []");
});

test("what a repository or folder no longer has was deleted", () => {
  const selection = {
    subscriptions: [],
    individualAssetIds: [ID, HOOK_ID],
    excludedAssetIds: [],
    disabledAssetIds: [ID],
  };

  const settled = settleUnavailable({
    catalog: {
      assets: [
        {
          kind: "hook",
          id: HOOK_ID,
          name: "check",
          origin: { type: "org", id: ID },
          publishedVersion: "1",
        },
      ],
      distributions: [],
    },
    selection,
    installed: new Map(),
    hidesAssets: false,
  });

  expect(settled.selection).toEqual({
    ...selection,
    individualAssetIds: [HOOK_ID],
    disabledAssetIds: [],
  });

  expect(settled.kept.size).toBe(0);
  expect(settled.events).toEqual([
    { type: "not-installed", id: ID, deleted: true },
  ]);
});

/** The checks `barndog doctor` reports about unavailable assets and sets. */
async function doctorChecks(server: Cloud) {
  const checks = JSON.parse(await server.run(["doctor", "--json"])) as {
    name: string;
    choices?: { command: string }[];
  }[];

  return checks
    .filter(({ name }) =>
      ["No longer shared", "Not installed", "Set unavailable"].includes(name),
    )
    .map(({ name, choices }) => ({
      name,
      commands: choices?.map(({ command }) => command),
    }));
}

/** Where a tool finds an installed Skill, following BarnDog's link. */
const skillFile = (server: Cloud) =>
  join(server.home, ".claude/skills/release-notes/SKILL.md");

test("keeping a Skill makes it the developer's own and settles the warning", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID] });
  offer(server, [ID, HOOK_ID]);
  await server.run(["sync"]);
  const before = await readFile(skillFile(server), "utf8");
  offer(server, [HOOK_ID], { deletedAssetIds: [] });

  expect(await doctorChecks(server)).toEqual([
    {
      name: "No longer shared",
      commands: [
        "barndog skills keep release-notes",
        "barndog skills remove release-notes",
      ],
    },
  ]);

  // Sync has nothing to do here, so status doesn't ask for one.
  const status = await server.run(["status"]);
  expect(status).toContain("no longer shared");
  expect(status).not.toContain("pending");

  const output = await server.run(["skills", "keep", "release-notes"]);

  // One result, and nothing about how sync got there.
  expect(output.trim().split("\n")).toHaveLength(1);
  expect(output).toContain("release-notes is yours now.");
  expect(await readFile(skillFile(server), "utf8")).toBe(before);
  expect(await doctorChecks(server)).toEqual([]);
  expect(await selected(server)).toEqual([HOOK_ID]);
  const copy = join(
    server.home,
    ".barndog/workspace/org/skills/release-notes/SKILL.md",
  );

  expect(await readFile(copy, "utf8")).toBe(before);

  // The shared one coming back doesn't replace the copy.
  offer(server, [ID, HOOK_ID], { deletedAssetIds: [] });
  await server.run(["sync"]);
  expect(await installedIds(server)).not.toContain(ID);
  expect(await readFile(skillFile(server), "utf8")).toBe(before);
});

test("keeping an MCP server and a Hook carries their settings along", async (t) => {
  const server = await machine(t, { individual: [HOOK_ID, MCP_ID] });
  offer(server, [HOOK_ID, MCP_ID]);
  await server.run(["sync"]);
  const { native, mcpServers = [] } = await readState(server.home);
  const entry = native.find(({ kind }) => kind === "mcp");
  const name = mcpServers[0]?.name ?? "";
  const runtime = testRuntime(server.home);
  await updateKeptValues(
    (secrets) =>
      withServerValues(secrets, MCP_ID, { TOKEN: { value: "kept" } }),
    runtime,
  );

  offer(server, [], { deletedAssetIds: [] });
  await server.run(["mcp", "keep", name]);
  await server.run(["hooks", "keep", HOOK_ID]);

  const after = await readState(server.home);
  const copy = after.native.find(({ kind }) => kind === "mcp");
  expect(copy).toMatchObject({ key: entry?.key, value: entry?.value });
  expect(copy?.id).not.toBe(MCP_ID);
  expect(after.installed.map(({ kind }) => kind)).toEqual(["hook"]);
  expect(await installedIds(server)).not.toContain(HOOK_ID);
  const secrets = await readFile(
    join(server.home, ".barndog/secrets.json"),
    "utf8",
  );

  expect(secrets).toContain(copy?.id);
  expect(secrets).not.toContain(MCP_ID);
  expect(await doctorChecks(server)).toEqual([]);
});

test("an MCP server from before definitions were recorded can't be kept", async (t) => {
  const server = await machine(t, { individual: [MCP_ID] });
  offer(server, [MCP_ID]);
  await server.run(["sync"]);
  const path = join(server.home, ".barndog/state.json");
  const older = JSON.parse(await readFile(path, "utf8")) as Record<
    string,
    unknown
  >;

  delete older.mcpDefinitions;
  await writeFile(path, JSON.stringify(older));
  offer(server, [], { deletedAssetIds: [] });

  await expect(server.run(["mcp", "keep", MCP_ID])).rejects.toThrow(
    "last synced by an older BarnDog",
  );

  expect(await installedIds(server)).toEqual([MCP_ID]);
});

test("keeping a set keeps what it installed and unsubscribes", async (t) => {
  const server = await machine(t, { team: true });
  offer(server, [ID, HOOK_ID], { set: [ID, HOOK_ID] });
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [] });
  const scope = `team/${TEAM_ID}`;

  expect(await doctorChecks(server)).toEqual([
    {
      name: "Set unavailable",
      commands: [`barndog sets keep ${scope}`, `barndog sets remove ${scope}`],
    },
  ]);

  await server.run(["sets", "keep", scope]);

  expect(await doctorChecks(server)).toEqual([]);
  expect(await installedIds(server)).toHaveLength(2);
  expect(await installedIds(server)).not.toContain(ID);
  const settings = await readSettings(server.home);
  expect(
    settings?.environment?.subscriptions.map((entry) => entry.scope.type),
  ).toEqual(["org"]);

  await expect(server.run(["sets", "keep", scope])).rejects.toThrow(
    "isn't a set that stopped being shared",
  );
});

test("only what stopped being shared can be kept, and a taken name stops it", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);

  await expect(server.run(["skills", "keep", "release-notes"])).rejects.toThrow(
    "release-notes is still shared with you",
  );

  offer(server, [], { deletedAssetIds: [] });
  const taken = join(
    server.home,
    ".barndog/workspace/org/skills/release-notes",
  );

  await mkdir(taken, { recursive: true });
  await writeFile(join(taken, "SKILL.md"), "mine");
  await expect(server.run(["skills", "keep", "release-notes"])).rejects.toThrow(
    "You already have your own Skill named release-notes",
  );

  expect(await readFile(join(taken, "SKILL.md"), "utf8")).toBe("mine");
  expect(await installedIds(server)).toEqual([ID]);
  expect(await selected(server)).toEqual([ID]);
});

test("a keep that can't finish leaves everything as it was", async (t) => {
  const server = await machine(t, { individual: [ID, MCP_ID] });
  offer(server, [ID, MCP_ID]);
  await server.run(["sync"]);
  const before = await readState(server.home);
  const { mcpServers = [] } = before;
  let reads = 0;
  // Keeping reads the catalog first, and the sync that follows can't.
  server.respond("GET", "/v1/environment/catalog", () =>
    reads++
      ? Response.json({ message: "UNAVAILABLE" }, { status: 503 })
      : { assets: [], distributions: [], deletedAssetIds: [] },
  );

  await expect(
    server.run(["mcp", "keep", mcpServers[0]?.name ?? ""]),
  ).rejects.toThrow();

  expect(reads).toBe(2);
  expect(await readState(server.home)).toEqual(before);
  expect(await selected(server)).toEqual([ID, MCP_ID]);
  expect(
    await readdir(join(server.home, ".barndog/workspace/org/mcp")),
  ).toEqual([".gitkeep"]);
});

test("an asset that was never installed leaves the list by its ID", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID] });
  offer(server, [HOOK_ID], { deletedAssetIds: [] });
  await server.run(["sync"]);

  const [check] = await doctorChecks(server);
  expect(check?.name).toBe("Not installed");
  const [command = ""] = check?.commands ?? [];
  await server.run(command.split(" ").slice(1));

  expect(await doctorChecks(server)).toEqual([]);
});

/** What the next command in a terminal would show. */
const announced = async (server: Cloud) =>
  renderNotices(await takeNotices(testRuntime(server.home))).join("\n");

/** A session-start sync, past the five-minute limit between two of them. */
async function backgroundSync(server: Cloud) {
  await rm(join(server.home, ".barndog/cloud-check.json"), { force: true });

  return server.run(["sync", "--auto"]);
}

test("a background sync saves what it found for the next command, once", async (t) => {
  const server = await machine(t, { individual: [HOOK_ID], team: true });
  offer(server, [ID, HOOK_ID], { set: [ID] });
  await server.run(["sync"]);
  offer(server, [], { set: [], deletedAssetIds: [ID] });

  expect(await backgroundSync(server)).toBe("");
  await backgroundSync(server);

  const message = await announced(server);
  expect(message).toContain("release-notes was deleted from your workspace");
  expect(message.match(/was deleted/g)).toHaveLength(1);
  expect(message.match(/no longer shared with you/g)).toHaveLength(1);
  expect(await announced(server)).toBe("");

  // Still true, but already known.
  await backgroundSync(server);
  expect(await announced(server)).toBe("");

  // Settled and then lost again, it is news again.
  offer(server, [HOOK_ID], { set: [], deletedAssetIds: [ID] });
  await backgroundSync(server);
  offer(server, [], { set: [], deletedAssetIds: [ID] });
  await backgroundSync(server);
  expect(await announced(server)).toContain("no longer shared with you");
});

test("what a manual sync prints isn't announced again", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID], team: true });
  offer(server, [ID, HOOK_ID], { set: [] });
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [HOOK_ID] });

  expect(await server.run(["sync", "--dry-run"])).toContain(
    "The next sync removes it",
  );

  const output = await server.run(["sync"]);

  expect(output).toContain("deleted from your workspace and removed");
  expect(output).toContain("A set you subscribe to isn't available");
  await backgroundSync(server);
  expect(await announced(server)).toBe("");
});

test("a damaged notices file only loses its notices", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  await writeFile(join(server.home, ".barndog/notices.json"), "{");

  expect(await announced(server)).toBe("");
});

/** Adds a line to an installed Skill, as someone editing it in place would. */
const editByHand = async (server: Cloud) =>
  writeFile(
    skillFile(server),
    `${await readFile(skillFile(server), "utf8")}\nMy note\n`,
  );

test("keeping a Skill edited by hand keeps the edits", async (t) => {
  const server = await machine(t, { individual: [ID, HOOK_ID] });
  offer(server, [ID, HOOK_ID]);
  await server.run(["sync"]);
  await editByHand(server);
  offer(server, [HOOK_ID], { deletedAssetIds: [] });

  // Nothing tells the developer to delete the only copy.
  const refused = server.run(["sync"]);
  await expect(refused).rejects.toMatchObject({
    hint: "barndog skills keep release-notes",
    command: undefined,
  });

  await server.run(["skills", "keep", "release-notes"]);

  expect(await readFile(skillFile(server), "utf8")).toContain("My note");
  await server.run(["sync"]);
  expect(await readFile(skillFile(server), "utf8")).toContain("My note");
  expect(await doctorChecks(server)).toEqual([]);
});

test("edits that break a Skill stop keep, and the installed copy stays", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  await writeFile(skillFile(server), "no front matter");
  offer(server, [], { deletedAssetIds: [] });

  await expect(server.run(["skills", "keep", "release-notes"])).rejects.toThrow(
    "BarnDog can't use the installed copy of release-notes",
  );

  expect(await readFile(skillFile(server), "utf8")).toBe("no front matter");
  expect(await selected(server)).toEqual([ID]);
});

test("a deleted Skill edited by hand isn't said to come back", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  await editByHand(server);
  offer(server, [], { deletedAssetIds: [ID] });

  await expect(server.run(["sync"])).rejects.toMatchObject({
    message: expect.stringContaining("copy that folder somewhere else first"),
    hint: "Delete the installed copy. BarnDog can't install it again.",
  });
});

test("keeping one asset leaves it out of a lost set", async (t) => {
  const server = await machine(t, { individual: [ID], team: true });
  offer(server, [ID, HOOK_ID], { set: [HOOK_ID] });
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [] });

  const { events } = JSON.parse(
    await server.run(["skills", "keep", "release-notes", "--json"]),
  ) as { events: { type: string; assets?: { id: string }[] }[] };

  expect(events.map(({ type }) => type)).not.toContain("lost-access");
  expect(
    events.find(({ type }) => type === "lost-set")?.assets?.map(({ id }) => id),
  ).toEqual([HOOK_ID]);
});

test("a Skill whose name is taken can be kept under a new one", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [] });
  const mine = join(
    server.home,
    ".barndog/workspace/org/skills/release-notes/SKILL.md",
  );

  const content = "---\nname: release-notes\ndescription: Mine\n---\n\nMine.\n";
  await mkdir(join(mine, ".."), { recursive: true });
  await writeFile(mine, content);

  const error: unknown = await server
    .run(["skills", "keep", "release-notes"])
    .catch((reason: unknown) => reason);

  expect(stripVTControlCharacters(renderError(error))).toBe(
    [
      "✖ You already have your own Skill named release-notes, so the one that was shared with you needs another name.",
      "",
      "  Keep it under a new name:",
      "  barndog skills keep release-notes --as <new-name>",
    ].join("\n"),
  );

  await expect(
    server.run(["skills", "keep", "release-notes", "--as", "Not a name"]),
  ).rejects.toThrow("Names use lowercase letters");

  const own = join(server.home, ".claude/skills/by-hand");
  await mkdir(own, { recursive: true });
  await writeFile(join(own, "SKILL.md"), content);
  await expect(
    server.run(["skills", "keep", "release-notes", "--as", "by-hand"]),
  ).rejects.toThrow("You already have a Skill named by-hand in Claude Code");

  await server.run(["skills", "keep", "release-notes", "--as", "old-notes"]);

  expect(await readFile(mine, "utf8")).toBe(content);
  expect(
    await readFile(
      join(server.home, ".claude/skills/old-notes/SKILL.md"),
      "utf8",
    ),
  ).toContain("name: old-notes");
});

test("a Hook goes by its own name, not its folder's", async (t) => {
  const server = await machine(t, { individual: [HOOK_ID] });
  offer(server, [HOOK_ID]);
  await server.run(["sync"]);
  const { installed } = await readState(server.home);
  const folder = basename(installed[0]?.path ?? "");
  const manifest = await readFile(
    join(installed[0]?.path ?? "", "hook.yaml"),
    "utf8",
  );

  const name = /^name: (.+)$/m.exec(manifest)?.[1] ?? "";
  expect(folder).not.toBe(name);
  offer(server, [], { deletedAssetIds: [] });

  expect(await server.run(["sync"])).not.toContain(folder);
  const { items } = await inventory(testRuntime(server.home));
  expect(items.map((item) => item.name)).toEqual([name]);
  expect(await doctorChecks(server)).toMatchObject([
    {
      commands: [`barndog hooks keep ${name}`, `barndog hooks remove ${name}`],
    },
  ]);

  const output = await server.run(["hooks", "keep", name, "--as", "my-check"]);
  expect(output).toContain("my-check is yours now.");
  const kept = await inventory(testRuntime(server.home));
  expect(kept.items).toMatchObject([
    { name: "my-check", origin: "local", state: "installed" },
  ]);
});

test("keeping a deleted Skill says it was deleted", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [ID] });
  const keep = () => server.run(["skills", "keep", "release-notes"]);

  await expect(keep()).rejects.toThrow(
    /^release-notes was deleted from your workspace\.$/,
  );

  await server.run(["sync"]);
  await takeNotices(testRuntime(server.home));
  await expect(keep()).rejects.toThrow(
    /^release-notes was deleted from your workspace\.$/,
  );

  await expect(server.run(["skills", "keep", "unknown"])).rejects.toThrow(
    "No Skill named unknown is installed on this machine.",
  );
});

test("a name clash calls the lost one no longer shared", async (t) => {
  const server = await machine(t, { individual: [ID] });
  offer(server, [ID]);
  await server.run(["sync"]);
  offer(server, [], { deletedAssetIds: [] });
  await mkdir(join(server.home, "drafts/release-notes"), { recursive: true });
  await writeFile(
    join(server.home, "drafts/release-notes/SKILL.md"),
    "---\nname: release-notes\ndescription: Mine\n---\n\nMine.\n",
  );

  await server.run([
    "skills",
    "add",
    join(server.home, "drafts/release-notes"),
    "--copy",
  ]);

  const output = await server.run(["sync"]);

  expect(output).toContain(
    "from local was skipped: the one no longer shared already installs one with that name.",
  );

  expect(output).not.toContain(`dev/${ID}`);
});

test("each choice puts its command on a line of its own", () => {
  const notices = renderNotices([
    {
      at: "2026-01-01T00:00:00.000Z",
      event: {
        type: "lost-access",
        asset: { id: ID, kind: "skill", name: "release-notes" },
      },
    },
  ]);

  expect(notices.map(stripVTControlCharacters)).toEqual([
    "",
    "While BarnDog synced in the background:",
    "",
    "! release-notes is no longer shared with you. You keep the version you have, without updates.",
    "",
    "  Keep it as your own:",
    "  barndog skills keep release-notes",
    "",
    "  Remove it:",
    "  barndog skills remove release-notes",
  ]);
});
