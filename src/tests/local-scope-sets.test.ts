import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type TestContext } from "vitest";
import { selectionState, withSelection } from "../config/environment.js";
import { readSettings, saveSettings } from "../config/settings.js";
import { changeSet, listSets } from "../features/environment/operations.js";
import { withLocalSubscription } from "../features/workspace/overlay.js";
import { localRepoSource } from "../features/workspace/repo-source.js";
import { localWorkspace } from "../features/workspace/setup.js";
import { cloud } from "./cloud.js";
import { testRuntime } from "./runtime.js";

/** A Cloud workspace with the local folder kept beside it, as setup leaves it. */
async function cloudWithKeptFolder(t: TestContext) {
  const server = await cloud(t);
  const runtime = testRuntime(server.home);
  const local = await localWorkspace(runtime);
  const model = await localRepoSource(local, runtime).model();
  const settings = {
    ...(await readSettings(server.home))!,
    localWorkspace: local,
  };

  await saveSettings(
    withSelection(
      settings,
      withLocalSubscription(selectionState(settings), model),
    ),
    server.home,
  );

  return { server, runtime, model, local };
}

test("a kept local folder is listed as the local scope, not an unknown org", async (t) => {
  const { server, runtime, model } = await cloudWithKeptFolder(t);

  const sets = await listSets(runtime);
  expect(sets.available).toContainEqual(
    expect.objectContaining({ id: model.organizationId, localOnly: true }),
  );

  const output = await server.run(["sets", "list"]);
  expect(output).toMatch(/local\s+My workspace\s+all\s+empty/);
  expect(output).not.toContain(model.organizationId);
  expect(output).not.toContain("unavailable");
});

test("the kept local folder counts its assets, and is empty once it has none", async (t) => {
  const { server, runtime, model, local } = await cloudWithKeptFolder(t);
  const count = async () =>
    (await listSets(runtime)).subscriptions.find(
      (s) => s.scope.id === model.organizationId,
    )?.assetCount;

  expect(await count()).toBe(0);

  const skill = join(local.path, "org/skills/notes");
  await mkdir(skill, { recursive: true });
  await writeFile(
    join(skill, "SKILL.md"),
    "---\nname: notes\ndescription: Notes\n---\nKeep notes.\n",
  );

  expect(await count()).toBe(1);
  expect(await server.run(["sets", "list"])).toMatch(
    /local\s+My workspace\s+all\s+enabled/,
  );
});

test("the kept local folder can be removed and installed again as local", async (t) => {
  const { server, runtime, model } = await cloudWithKeptFolder(t);
  const subscribed = async () =>
    ((await readSettings(server.home))?.environment?.subscriptions ?? []).some(
      (s) => s.scope.id === model.organizationId,
    );

  await changeSet("remove", { origin: "local" }, runtime);
  expect(await subscribed()).toBe(false);
  expect(await server.run(["sets", "list"])).toMatch(
    /Available[\s\S]*local\s+My workspace/,
  );

  await server.run(["sets", "install", "local", "--mode", "all"]);
  expect(await subscribed()).toBe(true);
});
