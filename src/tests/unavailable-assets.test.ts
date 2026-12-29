import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type TestContext } from "vitest";
import * as contract from "@barndog-ai/api-contract";

import { readSettings } from "../config/settings.js";
import { readState } from "../config/state.js";
import { settleUnavailable } from "../features/environment/unavailable.js";
import { inventory } from "../features/inventory/index.js";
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
    state: { version: 1, links: [], native: [], installed: [] },
    hidesAssets: false,
  });

  expect(settled.selection).toEqual({
    ...selection,
    individualAssetIds: [HOOK_ID],
    disabledAssetIds: [],
  });

  expect(settled.kept.size).toBe(0);
  expect(settled.notices).toHaveLength(1);
});
