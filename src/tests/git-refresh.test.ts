/**
 * `barndog ui` reads a Git workspace several times at once. Git refuses to
 * change one repository twice at a time, so those reads must not each refresh
 * the clone.
 */
import { beforeEach, expect, test, vi, type TestContext } from "vitest";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RefreshPolicy } from "../features/workspace/source.js";
import { barndogPaths } from "../config/paths.js";
import { git } from "../features/workspace/git.js";
import { gitRepoSource } from "../features/workspace/repo-source.js";
import { connectGitWorkspace } from "../features/workspace/setup.js";
import { writeAtomic } from "../shared/files.js";
import { testRuntime } from "./runtime.js";

vi.mock("../features/workspace/git.js", async (original) => {
  const actual =
    await original<typeof import("../features/workspace/git.js")>();

  return { ...actual, git: vi.fn(actual.git) };
});

const actual = await vi.importActual<
  typeof import("../features/workspace/git.js")
>("../features/workspace/git.js");

/** The commands of a refresh that write to the clone, for which Git locks it. */
const writers = ["init", "config", "fetch"];

/** Those that ran, in the order they started. */
let writes: string[];
/** The most of them that ran at once. */
let atOnce: number;

beforeEach(() => {
  writes = [];
  atOnce = 0;
  let running = 0;

  vi.mocked(git).mockImplementation(async (args, runtime, options) => {
    const [command = ""] = args;
    if (!options?.repo?.endsWith(".git") || !writers.includes(command)) {
      return actual.git(args, runtime, options);
    }

    writes.push(command);
    atOnce = Math.max(atOnce, ++running);
    try {
      return await actual.git(args, runtime, options);
    } finally {
      running--;
    }
  });
});

const fetches = () => writes.filter((command) => command === "fetch").length;

/** A machine whose Git workspace was last fetched hours ago, before `newer` was published. */
async function staleWorkspace(t: TestContext) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "barndog-refresh-")),
  );

  t.onTestFinished(() => rm(root, { recursive: true, force: true }));
  const repo = join(root, "upstream");
  const home = join(root, "home");
  await mkdir(repo);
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

  const publish = async (name: string) => {
    await mkdir(join(repo, "org/skills", name), { recursive: true });
    await writeFile(
      join(repo, "org/skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Helps.\n---\nSteps.\n`,
    );

    await git(["add", "."], runtime, { repo });
    await git(["commit", "--quiet", "-m", name], runtime, { repo });
  };

  await git(["init", "--quiet", "--initial-branch=main"], runtime, { repo });
  await writeFile(
    join(repo, "barndog.yaml"),
    `version: 1\nworkspaceId: ${randomUUID()}\nname: Fixture\n`,
  );

  await publish("older");
  const workspace = await connectGitWorkspace(repo, "main", runtime);
  const state = barndogPaths(home).fetchState(workspace.workspaceId);
  const saved: unknown = JSON.parse(await readFile(state, "utf8"));
  await writeAtomic(
    state,
    JSON.stringify({
      ...(saved as object),
      fetchedAt: new Date(0).toISOString(),
    }),
  );

  await publish("newer");
  writes = [];

  return {
    repo,
    publish,
    /** Reads the workspace the way one command or one of the page's requests does. */
    read: async (refresh: RefreshPolicy) => {
      const source = gitRepoSource(workspace, runtime, { refresh });
      const { assets } = await source.model();

      return {
        names: assets.map((asset) => asset.name).sort(),
        notices: source.notices(),
      };
    },
  };
}

const latest = { names: ["newer", "older"], notices: [] };

test("reads that accept a recent fetch share the one under way", async (t) => {
  const { read } = await staleWorkspace(t);

  expect(
    await Promise.all([read("auto"), read("auto"), read("auto")]),
  ).toStrictEqual([latest, latest, latest]);

  expect(fetches()).toBe(1);
  expect(atOnce).toBe(1);
});

test("reads that must have the latest take turns, and each fetches", async (t) => {
  const { read } = await staleWorkspace(t);

  expect(await Promise.all([read("always"), read("always")])).toStrictEqual([
    latest,
    latest,
  ]);

  expect(fetches()).toBe(2);
  expect(atOnce).toBe(1);
});

test("an unreachable host is tried once for all of them, and again later", async (t) => {
  const { read, repo, publish } = await staleWorkspace(t);
  const away = `${repo}-away`;
  await rename(repo, away);

  const cached = {
    names: ["older"],
    notices: [expect.stringMatching(/^Can't reach .*upstream, so this uses/)],
  };

  expect(
    await Promise.all([read("auto"), read("auto"), read("auto")]),
  ).toStrictEqual([cached, cached, cached]);

  expect(fetches()).toBe(1);

  await rename(away, repo);
  await publish("newest");
  expect(await read("auto")).toStrictEqual({
    names: ["newer", "newest", "older"],
    notices: [],
  });
});

test("a refresh that fails after another worked keeps what that one fetched", async (t) => {
  const { read, repo } = await staleWorkspace(t);
  const first = read("always");
  const hostGone = first.then(() => rm(repo, { recursive: true }));
  const recorded = vi.mocked(git).getMockImplementation()!;
  vi.mocked(git).mockImplementation(async (args, runtime, options) => {
    if (args[0] === "fetch" && fetches() === 1) {
      await hostGone;
    }

    return recorded(args, runtime, options);
  });

  await vi.waitFor(() => expect(writes).toContain("init"), { interval: 1 });
  const second = read("always");

  expect(await first).toStrictEqual(latest);
  expect(await second).toStrictEqual({
    names: latest.names,
    notices: [expect.stringContaining("less than a minute ago")],
  });
});
