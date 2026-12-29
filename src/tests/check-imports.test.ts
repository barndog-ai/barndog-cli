import { expect, test, vi, type TestContext } from "vitest";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveSettings } from "../config/settings.js";
import {
  checkImports,
  ensureLocalWorkspace,
} from "../features/imports/local.js";
import { fetchRemote } from "../features/imports/remote.js";
import { git } from "../features/workspace/git.js";
import { addPackages } from "../ui/web/add.js";
import { testRuntime } from "./runtime.js";

vi.mock("../features/imports/remote.js", async (original) => {
  const actual =
    await original<typeof import("../features/imports/remote.js")>();

  return { ...actual, fetchRemote: vi.fn(actual.fetchRemote) };
});

const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Helps with ${name}.\n---\n\n${body}\n`;

/** A set-up machine, and a way to commit Skills to repositories beside it. */
async function machine(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "barndog-check-")));
  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  await mkdir(home);
  const runtime = testRuntime(home, {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.test",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.test",
    },
  });

  await saveSettings({ harnesses: ["claude"] }, home);

  /** Writes each Skill with this body and commits them, creating the repository at first. */
  const publish = async (name: string, skills: string[], body: string) => {
    const repo = join(root, name);
    await mkdir(repo, { recursive: true });
    await git(["init", "--quiet", "--initial-branch=main"], runtime, { repo });
    for (const each of skills) {
      await mkdir(join(repo, each), { recursive: true });
      await writeFile(join(repo, each, "SKILL.md"), skill(each, body));
    }

    await git(["add", "."], runtime, { repo });
    await git(["commit", "--quiet", "-m", body], runtime, { repo });

    return repo;
  };

  return { runtime, publish };
}

test("checking for updates compares every imported asset, and names the ones it can't compare", async (t) => {
  const { runtime, publish } = await machine(t);
  expect(await checkImports("skill", runtime)).toStrictEqual([]);

  const shared = ["edited", "same", "stale"];
  const sharedRepo = await publish("shared", shared, "First.");
  const goneRepo = await publish("gone", ["orphan"], "First.");
  for (const [source, only] of [
    [sharedRepo, shared],
    [goneRepo, ["orphan"]],
  ] as const) {
    await addPackages(
      { kind: "skill", source, only: [...only], updates: "manual" },
      runtime,
    );
  }

  const { path } = await ensureLocalWorkspace(runtime);
  const file = (name: string) => join(path, "org/skills", name, "SKILL.md");
  await publish("shared", ["stale"], "Second.");
  await writeFile(file("edited"), skill("edited", "Mine."));
  await rm(goneRepo, { recursive: true, force: true });
  vi.mocked(fetchRemote).mockClear();

  const checks = await checkImports("skill", runtime);
  expect(
    [...checks].sort((a, b) => a.name.localeCompare(b.name)),
  ).toStrictEqual([
    {
      type: "problem",
      name: "edited",
      problem: "edited was edited locally, so updating would lose those edits.",
      fix: "barndog skills update edited --force",
    },
    expect.objectContaining({ type: "problem", name: "orphan" }),
    expect.objectContaining({ type: "compared", name: "same", changes: [] }),
    expect.objectContaining({
      type: "compared",
      name: "stale",
      changes: [expect.objectContaining({ path: "SKILL.md" })],
    }),
  ]);

  // Each repository was fetched once, never prompting, and nothing was written.
  expect(
    vi.mocked(fetchRemote).mock.calls.map(([, options]) => options),
  ).toStrictEqual([{ allowPrompt: false }, { allowPrompt: false }]);

  expect(await readFile(file("stale"), "utf8")).toContain("First.");
  expect(await checkImports("hook", runtime)).toStrictEqual([]);
});
