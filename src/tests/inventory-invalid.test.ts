/**
 * Nothing checks a Git or local workspace before its files change, so a list
 * must stay whole when some of them are broken, and agree with what sync does.
 */
import { beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { saveSettings } from "../config/settings.js";
import { synchronize } from "../features/environment/sync.js";
import {
  inventory,
  type InventoryItem,
  type InventoryOptions,
} from "../features/inventory/index.js";
import { loadWorkspace } from "../features/workspace/format.js";
import { folderSnapshot } from "../features/workspace/snapshot.js";
import type { RuntimeContext } from "../runtime.js";
import { testRuntime } from "./runtime.js";

const skill = (name: string) =>
  `---\nname: ${name}\ndescription: Helps with ${name}.\n---\nSteps.\n`;

const NO_DESCRIPTION = "---\nname: review\n---\nSteps.\n";

let folder: string;
let runtime: RuntimeContext;

const write = async (files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
};

/** Follows everything the folder shares, as a machine set up on it does. */
async function followAll() {
  const model = await loadWorkspace(await folderSnapshot(folder, runtime));
  await saveSettings(
    {
      harnesses: ["claude"],
      localWorkspace: { path: folder, workspaceId: model.config.workspaceId },
      environment: {
        subscriptions: model.scopes.map(({ type, id }) => ({
          scope: { type, id },
          mode: "all",
          enabled: true,
        })),
        individualAssetIds: [],
        excludedAssetIds: [],
        disabledAssetIds: [],
      },
    },
    runtime.home,
  );
}

const listed = async (options?: InventoryOptions) => {
  const { items, offline } = await inventory(runtime, options);

  return {
    offline,
    states: items.map((i) => `${i.kind} ${i.origin}/${i.name}: ${i.state}`),
    items: new Map(items.map((i): [string, InventoryItem] => [i.name, i])),
  };
};

beforeEach(async (t) => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "barndog-invalid-")),
  );

  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  folder = join(root, "workspace");
  await mkdir(home);
  runtime = testRuntime(home);
  await write({
    "barndog.yaml": `version: 1\nworkspaceId: ${randomUUID()}\nname: Mine\nteams:\n  web:\n    name: Web\n`,
    "org/skills/notes/SKILL.md": skill("notes"),
  });
});

test("a broken MCP file leaves the rest of the list, and its checks, as they are", async () => {
  await write({
    "org/mcp/broken.yaml": "transport: stdio\ndescription: Broken\n",
    "org/mcp/docs.yaml":
      "description: Docs\ntransport: http\nurl: https://docs.example.com/mcp\nauthentication: environment\nheaders:\n  Authorization:\n    secretRef: DOCS_TOKEN\n",
  });

  await followAll();
  await synchronize(undefined, runtime);

  const { offline, states, items } = await listed({ checkVariables: true });
  expect(offline).toBeNull();
  expect(states).toStrictEqual([
    "mcp local/broken: pending",
    "mcp local/docs: installed",
    "skill local/notes: installed",
  ]);

  expect(items.get("docs")?.unsetVariables).toStrictEqual(["DOCS_TOKEN"]);
  expect(items.get("broken")).not.toHaveProperty("variables");
});

test("an asset sync skips for its files says why, when asked", async () => {
  await write({ "org/skills/review/SKILL.md": NO_DESCRIPTION });
  await followAll();
  await synchronize(undefined, runtime);

  const { items } = await listed({ explainInvalid: true });
  expect(items.get("review")).toMatchObject({
    state: "pending",
    invalid: expect.stringContaining("a description"),
  });

  expect(items.get("notes")).not.toHaveProperty("invalid");
  expect((await listed()).items.get("review")).not.toHaveProperty("invalid");
});

test("a broken asset that isn't installed takes no other asset's name", async () => {
  await write({
    "org/skills/review/SKILL.md": NO_DESCRIPTION,
    "teams/web/skills/review/SKILL.md": skill("review"),
  });

  await followAll();
  const events = await synchronize(undefined, runtime);
  expect(events.filter((event) => event.type === "clash")).toStrictEqual([]);

  const { states } = await listed();
  expect(states).toContain("skill team/web/review: installed");
  expect(states.filter((state) => state.endsWith("clash"))).toStrictEqual([]);
});
