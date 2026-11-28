import { expect, test, type TestContext } from "vitest";
import * as contract from "@barndog-ai/api-contract";
import { inventory } from "../features/inventory/index.js";
import { cloud, HOOK_ID, ID, MCP_ID, type Cloud } from "./cloud.js";
import { sample } from "./sample.js";
import { testRuntime } from "./runtime.js";

// Sync installs from what the catalog lists: a package's commit and an MCP's
// definition. Only a catalog from an older server, without them, makes sync
// fetch each asset on its own.

/** `GET /v1/{skills,hooks,mcps}/{id}`: one asset's description, not its package. */
const DETAIL_REQUEST = /^GET \/v1\/(?:skills|hooks|mcps)\/[^/?]+$/;

const PACKAGE_REQUEST =
  /^GET \/v1\/(?:skills|hooks)\/[^/]+\/versions\/\d+\/package$/;

async function selectedEverything(t: TestContext) {
  return cloud(t, {
    harnesses: ["claude"],
    environment: {
      subscriptions: [],
      individualAssetIds: [ID, HOOK_ID, MCP_ID],
      excludedAssetIds: [],
      disabledAssetIds: [],
    },
  });
}

/** Runs one sync and returns the requests it made. */
async function sync(server: Cloud) {
  const before = server.requests.length;
  await server.run(["sync"]);

  return server.requests.slice(before);
}

async function installedStates(server: Cloud) {
  const { items } = await inventory(testRuntime(server.home));

  return Object.fromEntries(
    [ID, HOOK_ID, MCP_ID].map((id) => [
      id,
      items.find((item) => item.id === id)?.state,
    ]),
  );
}

const everythingInstalled = {
  [ID]: "installed",
  [HOOK_ID]: "installed",
  [MCP_ID]: "installed",
};

test("sync installs every kind from the catalog without fetching each asset", async (t) => {
  const server = await selectedEverything(t);

  const requests = await sync(server);

  expect(requests.filter((r) => DETAIL_REQUEST.test(r))).toEqual([]);
  expect(requests.filter((r) => PACKAGE_REQUEST.test(r))).toHaveLength(2);
  expect(await installedStates(server)).toEqual(everythingInstalled);
});

test("a catalog without versions or definitions falls back to fetching each asset", async (t) => {
  const server = await selectedEverything(t);
  const asset = sample(
    contract.environmentAssetSchema.omit({ version: true, definition: true }),
  );

  server.respond("GET", "/v1/environment/catalog", {
    assets: [
      { ...asset, kind: "skill", id: ID },
      { ...asset, kind: "hook", id: HOOK_ID },
      { ...asset, kind: "mcp", id: MCP_ID },
    ],
    distributions: [],
  });

  const requests = await sync(server);

  expect(requests.filter((r) => DETAIL_REQUEST.test(r)).sort()).toEqual(
    [
      `GET /v1/skills/${ID}`,
      `GET /v1/hooks/${HOOK_ID}`,
      `GET /v1/mcps/${MCP_ID}`,
    ].sort(),
  );

  expect(await installedStates(server)).toEqual(everythingInstalled);
});

test("an unchanged second sync downloads no packages", async (t) => {
  const server = await selectedEverything(t);
  await sync(server);

  const requests = await sync(server);

  expect(
    requests.filter((r) => PACKAGE_REQUEST.test(r) || DETAIL_REQUEST.test(r)),
  ).toEqual([]);

  expect(await installedStates(server)).toEqual(everythingInstalled);
});
