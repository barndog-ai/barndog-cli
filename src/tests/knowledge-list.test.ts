import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, type TestContext } from "vitest";
import * as contract from "@barndog-ai/api-contract";

import { readSettings, saveSettings } from "../config/settings.js";
import type { Subscription } from "../config/selection.js";
import {
  knowledgeIndexText,
  knowledgeList,
} from "../features/knowledge/index.js";
import { localWorkspace } from "../features/workspace/setup.js";
import { barndogPaths } from "../config/paths.js";
import { cloud, ID, type Cloud } from "./cloud.js";
import { testRuntime } from "./runtime.js";
import { sample } from "./sample.js";

type Owner = {
  type: "org" | "team" | "repo" | "dev";
  id: string;
  slug: string;
};

const org: Owner = { type: "org", id: ID, slug: "acme" };

const web: Owner = { type: "team", id: randomUUID(), slug: "web" };

const payments: Owner = { type: "team", id: randomUUID(), slug: "payments" };

const me: Owner = { type: "dev", id: ID, slug: "me" };

const bob: Owner = { type: "dev", id: randomUUID(), slug: "bob" };

const document = (
  name: string,
  owner: Owner,
  {
    followers = [],
    always = true,
  }: { followers?: Owner[]; always?: boolean } = {},
) => ({
  ...sample(contract.knowledgeIndexSchema.shape.documents.element),
  id: randomUUID(),
  name,
  description: `About ${name}`,
  accessMode: always ? ("always" as const) : ("on-demand" as const),
  owner,
  follows: followers.map((scope) => ({ scope, frozenVersion: null })),
});

type Listed = ReturnType<typeof document>;

/** Serves `documents` like the server does, filtering by an exact name. */
function serve(server: Cloud, documents: Listed[]) {
  server.respond("GET", "/v1/knowledge", (request: Request) => {
    const name = new URL(request.url).searchParams.get("name");

    return {
      documents: documents.filter((doc) => !name || doc.name === name),
      nextCursor: null,
      total: documents.length,
    };
  });

  server.respond(
    "GET",
    "/v1/knowledge/([^/]+)",
    (_: Request, match: RegExpMatchArray) => {
      const doc = documents.find(({ id }) => id === match[1])!;

      return sample(contract.knowledgeDocumentSchema, {
        id: doc.id,
        version: sample(contract.knowledgeVersionSchema, {
          content: sample(contract.knowledgeContentSchema, {
            name: doc.name,
            markdown: `${doc.owner.slug} wrote ${doc.name}\n`,
          }),
        }),
      });
    },
  );
}

async function subscribe(server: Cloud, ...subscriptions: Subscription[]) {
  const settings = (await readSettings(server.home))!;
  await saveSettings(
    {
      ...settings,
      environment: {
        subscriptions,
        individualAssetIds: [],
        excludedAssetIds: [],
        disabledAssetIds: [],
      },
    },
    server.home,
  );
}

const to = (scope: Owner, enabled = true): Subscription => ({
  scope: { type: scope.type as "team", id: scope.id },
  mode: "all",
  enabled,
});

/** The list as `[name, owner, added by]`, from what a script would read. */
async function list(server: Cloud): Promise<[string, string, string[]][]> {
  const rows = JSON.parse(
    await server.run(["knowledge", "list", "--json"]),
  ) as { name: string; owner: string; addedBy: string[] }[];

  return rows.map((row) => [row.name, row.owner, row.addedBy]);
}

const saved = async (server: Cloud) =>
  (await readSettings(server.home))!.knowledgeDocuments;

async function setUp(t: TestContext) {
  const server = await cloud(t);
  await subscribe(server, to(web));
  const documents = {
    handbook: document("handbook", org),
    frontend: document("frontend", web),
    oncall: document("oncall-guide", payments, { followers: [web] }),
    refunds: document("refunds", payments),
    mine: document("notes", me, { always: false }),
    bobs: document("bobs-notes", bob),
  };

  serve(server, Object.values(documents));

  return { server, documents };
}

test("the list has the organization's, subscribed teams' and own documents, and says why", async (t) => {
  const { server } = await setUp(t);
  expect(await list(server)).toStrictEqual([
    ["handbook", "org", ["org"]],
    ["frontend", "team/web", ["team/web"]],
    // Payments owns it, but Web follows it.
    ["oncall-guide", "team/payments", ["team/web"]],
    ["notes", "dev/me", ["you"]],
  ]);

  // Following widens nothing for a disabled subscription.
  await subscribe(server, to(web, false));
  expect((await list(server)).map(([name]) => name)).toStrictEqual([
    "handbook",
    "notes",
  ]);
});

test("a document the organization follows reaches everyone", async (t) => {
  const { server } = await setUp(t);
  serve(server, [document("rota", payments, { followers: [org] })]);
  expect(await list(server)).toStrictEqual([
    ["rota", "team/payments", ["org"]],
  ]);
});

test("tags are gone from --json", async (t) => {
  const { server } = await setUp(t);
  expect(await server.run(["knowledge", "list", "--json"])).not.toContain(
    "tags",
  );
});

test("installing puts a document on the list, and removing takes it off again", async (t) => {
  const { server, documents } = await setUp(t);
  expect(await server.run(["knowledge", "install", "refunds"])).toMatch(
    /refunds.*team\/payments.*is on your list/,
  );

  expect(await saved(server)).toStrictEqual({
    installed: [documents.refunds.id],
    removed: [],
  });

  expect(await list(server)).toContainEqual([
    "refunds",
    "team/payments",
    ["you"],
  ]);

  // Nothing else supplies it, so there is nothing to remember.
  await server.run(["knowledge", "remove", "refunds"]);
  expect(await saved(server)).toStrictEqual({ installed: [], removed: [] });
  expect(await list(server)).not.toContainEqual(
    expect.arrayContaining(["refunds"]),
  );
});

test("removing hides a document a team or the organization supplies, until it is installed again", async (t) => {
  const { server, documents } = await setUp(t);
  await server.run(["knowledge", "remove", "handbook"]);
  await server.run(["knowledge", "remove", "frontend"]);
  expect(await saved(server)).toStrictEqual({
    installed: [],
    removed: [documents.handbook.id, documents.frontend.id],
  });

  expect((await list(server)).map(([name]) => name)).toStrictEqual([
    "oncall-guide",
    "notes",
  ]);

  expect(await server.run(["knowledge", "list"])).toMatch(
    /bring back one you removed: handbook \(org\), frontend \(team\/web\)/,
  );

  // It can still be read by name.
  expect(await server.run(["knowledge", "get", "handbook"])).toContain(
    "acme wrote handbook",
  );

  await server.run(["knowledge", "install", "handbook"]);
  expect(await saved(server)).toStrictEqual({
    installed: [documents.handbook.id],
    removed: [documents.frontend.id],
  });

  expect(await list(server)).toContainEqual([
    "handbook",
    "org",
    ["org", "you"],
  ]);
});

test("choices follow a document that is renamed, and drop one that is deleted", async (t) => {
  const { server, documents } = await setUp(t);
  await server.run(["knowledge", "install", "refunds"]);
  await server.run(["knowledge", "remove", "handbook"]);
  serve(server, [
    { ...documents.refunds, name: "money-back" },
    { ...documents.handbook, name: "company-handbook" },
  ]);

  expect(await list(server)).toStrictEqual([
    ["money-back", "team/payments", ["you"]],
  ]);

  serve(server, []);
  expect(await list(server)).toStrictEqual([]);
});

test("a name several owners use needs --owner", async (t) => {
  const { server, documents } = await setUp(t);
  const rival = document("oncall-guide", bob);
  serve(server, [...Object.values(documents), rival]);

  for (const command of ["get", "install"]) {
    await expect(
      server.run(["knowledge", command, "oncall-guide"]),
    ).rejects.toMatchObject({
      message:
        "oncall-guide exists in several scopes: team/payments, dev/bob. Choose one with --owner.",
      hint: `barndog knowledge ${command} oncall-guide --owner team/payments`,
    });
  }

  expect(
    await server.run([
      "knowledge",
      "get",
      "oncall-guide",
      "--owner",
      "dev/bob",
    ]),
  ).toContain("bob wrote oncall-guide");

  // Only one of them is on the list, so removing has nothing to ask.
  await server.run(["knowledge", "remove", "oncall-guide"]);
  expect((await saved(server))?.removed).toStrictEqual([documents.oncall.id]);
  await server.run([
    "knowledge",
    "install",
    "oncall-guide",
    "--owner",
    "dev:bob",
  ]);

  expect((await saved(server))?.installed).toStrictEqual([rival.id]);
});

test("a document's ID works in place of its name", async (t) => {
  const { server, documents } = await setUp(t);
  expect(
    await server.run(["knowledge", "get", documents.refunds.id]),
  ).toContain("payments wrote refunds");
});

test("unknown, unlisted and missing names say what to do", async (t) => {
  const { server } = await setUp(t);
  await expect(server.run(["knowledge", "get", "nowhere"])).rejects.toThrow(
    "No knowledge document named nowhere that you can read.",
  );

  await expect(
    server.run(["knowledge", "get", "refunds", "--owner", "org"]),
  ).rejects.toThrow("No knowledge document named refunds in org");

  await expect(server.run(["knowledge", "remove", "refunds"])).rejects.toThrow(
    "refunds isn't on your list.",
  );

  for (const command of ["install", "remove"]) {
    await expect(server.run(["knowledge", command])).rejects.toMatchObject({
      hint: `barndog knowledge ${command} <name>`,
    });
  }
});

test("the session-start index names the owner only of a name used twice", async (t) => {
  const { server, documents } = await setUp(t);
  const runtime = testRuntime(server.home);
  const index = async () =>
    knowledgeIndexText(await knowledgeList(true, runtime));

  expect(await index()).toBe(
    [
      "Available knowledge (retrieve full content with barndog knowledge get <name>):",
      "- handbook: About handbook",
      "- frontend: About frontend",
      "- oncall-guide: About oncall-guide",
    ].join("\n"),
  );

  // The other one isn't on the list, but `get` would have to choose.
  serve(server, [...Object.values(documents), document("frontend", bob)]);
  const text = await index();
  expect(text).toContain("adding --owner <owner> where an entry names one");
  expect(text).toContain("- frontend (owner: team/web): About frontend");
  expect(text).toContain("- handbook: About handbook");
});

test("a server from before followers still lists what it can", async (t) => {
  const { server, documents } = await setUp(t);
  serve(
    server,
    Object.values(documents).map(({ follows, ...doc }) => {
      void follows;

      return doc as Listed;
    }),
  );

  expect((await list(server)).map(([name]) => name)).toStrictEqual([
    "handbook",
    "frontend",
    "notes",
  ]);
});

test("a local document is on the list under its own owner, beside a shared one", async (t) => {
  const { server } = await setUp(t);
  const local = await localWorkspace(testRuntime(server.home));
  await saveSettings(
    { ...(await readSettings(server.home))!, localWorkspace: local },
    server.home,
  );

  const file = join(local.path, "org/knowledge/handbook.md");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "---\ndescription: Mine\n---\nMy own\n");
  expect(await list(server)).toContainEqual(["handbook", "local", ["you"]]);
  expect(
    await server.run(["knowledge", "get", "handbook", "--owner", "local"]),
  ).toContain("My own");

  await server.run(["knowledge", "remove", "handbook", "--owner", "local"]);
  expect(await list(server)).not.toContainEqual(
    expect.arrayContaining(["local"]),
  );
});

test("a full move to a team keeps the document on the mover's list", async (t) => {
  const { server } = await setUp(t);
  const local = await localWorkspace(testRuntime(server.home));
  await saveSettings(
    { ...(await readSettings(server.home))!, localWorkspace: local },
    server.home,
  );

  const file = join(local.path, "org/knowledge/runbook.md");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "---\ndescription: Steps\n---\nDo it\n");
  server.respond("GET", "/v1/scopes", [
    { ...payments, name: "Payments", canPublish: true },
  ]);

  const published = document("runbook", payments);
  server.respond(
    "POST",
    "/v1/knowledge/publish",
    sample(contract.knowledgeDocumentSchema, { id: published.id }),
  );

  await server.run([
    "local",
    "move",
    "runbook",
    "--to",
    "team/payments",
    "--no-keep-local",
    "--json",
  ]);

  serve(server, [published]);
  expect(await list(server)).toStrictEqual([
    ["runbook", "team/payments", ["you"]],
  ]);
});

test("a hand-edited list of documents is checked", async (t) => {
  const { server } = await setUp(t);
  const path = barndogPaths(server.home).settings;
  const text = await readFile(path, "utf8");
  await writeFile(
    path,
    `${text}\nknowledgeDocuments:\n  installed: [handbook]\n`,
  );

  await expect(server.run(["knowledge", "list"])).rejects.toThrow(
    "knowledgeDocuments must list document IDs",
  );
});
