/** `owner` was `origin` until 0.3.0: files saved before that still work, and the old option says what replaced it. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";

import { barndogPaths, localWorkspaceFiles } from "../config/paths.js";
import { listRestorable } from "../features/adoption/restorable.js";
import { find, save } from "../features/collaboration/workspace-store.js";
import { readMoved } from "../features/workspace/overlay.js";
import { cloud, ID } from "./cloud.js";
import { testRuntime } from "./runtime.js";

test("a working copy pulled before the rename keeps its owner and its pending upload", async (t) => {
  const server = await cloud(t);
  const cwd = join(server.home, "copy");
  await server.run([
    "skills",
    "pull",
    "release-notes",
    "--owner",
    "org",
    "--directory",
    cwd,
  ]);

  const runtime = testRuntime(server.home, { cwd });
  const record = join(
    barndogPaths(server.home).workingCopies,
    `${createHash("sha256").update(cwd).digest("hex")}.json`,
  );

  const { owner, ...saved } = JSON.parse(
    await readFile(record, "utf8"),
  ) as Record<string, unknown>;

  const pending = {
    title: "First version",
    baseVersionId: null,
    idempotencyKey: "k1",
    name: "release-notes",
  };

  await writeFile(
    record,
    JSON.stringify({
      ...saved,
      origin: owner,
      pending: { metadata: { ...pending, origin: owner }, files: [] },
    }),
  );

  const work = await find(runtime);
  expect(work.owner).toStrictEqual({ type: "org", id: ID });
  expect(work.pending?.metadata).toStrictEqual({ ...pending, owner });

  await save(work, runtime);
  expect(await readFile(record, "utf8")).not.toContain('"origin"');
});

test("a move and a set-aside asset recorded before the rename are still read", async (t) => {
  const { home } = await cloud(t);
  const folder = barndogPaths(home).localWorkspace;
  await mkdir(folder, { recursive: true });
  const move = { kind: "skill", path: "org/skills/notes", name: "notes" };
  await writeFile(
    localWorkspaceFiles(folder).moved,
    JSON.stringify([{ ...move, originId: ID }]),
  );

  expect(await readMoved(folder)).toStrictEqual([{ ...move, ownerId: ID }]);

  const { record } = barndogPaths(home).adoption(ID);
  await mkdir(dirname(record), { recursive: true });
  await writeFile(
    record,
    JSON.stringify({
      id: ID,
      createdAt: new Date().toISOString(),
      status: "applied",
      files: [],
      items: [
        {
          key: "claude/skill/notes",
          description: "Notes",
          assetId: ID,
          harness: "claude",
          kind: "skill",
          name: "notes",
          original: { type: "folder", path: join(home, "notes") },
          undone: false,
        },
      ],
      instead: { id: ID, kind: "skill", name: "notes", origin: "team/web" },
    }),
  );

  expect(await listRestorable(home)).toMatchObject([
    { key: "skill/notes", replacedBy: "team/web" },
  ]);
});

for (const command of [
  ["skills", "install", "release-notes"],
  ["github", "import", "release-notes"],
  ["push"],
]) {
  test(`barndog ${command.join(" ")} --origin names the new option`, async (t) => {
    const server = await cloud(t);

    await expect(
      server.run([...command, "--origin", "team/web"]),
    ).rejects.toMatchObject({
      message: "--origin is now --owner.",
      hint: "Run the command again with --owner team/web",
    });
  });
}

test("a server that still sends origin is reported as too old, with what to do", async (t) => {
  const server = await cloud(t);
  const asset = {
    kind: "skill",
    id: ID,
    name: "release-notes",
    origin: { type: "org", id: ID, slug: "acme" },
    publishedVersion: ID,
  };

  server.respond("GET", "/v1/environment/catalog", () =>
    Response.json({ assets: [asset], distributions: [] }),
  );

  await expect(server.run(["sync"])).rejects.toMatchObject({
    message: "This BarnDog server is too old for this CLI.",
    hint: expect.stringContaining("barndog@0.2.5") as string,
  });

  // Any other field a server gets wrong stays what it is: a broken contract.
  server.respond("GET", "/v1/environment/catalog", () =>
    Response.json({ assets: [{ ...asset, owner: asset.origin, id: 7 }] }),
  );

  await expect(server.run(["sync"])).rejects.toHaveProperty("name", "ZodError");
});
