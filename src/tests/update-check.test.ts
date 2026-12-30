import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import semver from "semver";
import { expect, test, vi, type TestContext } from "vitest";

import { barndogPaths } from "../config/paths.js";
import {
  recordRun,
  refreshUpdateCheck,
  updateCheck,
} from "../features/update-check/index.js";
import { HTTP_STATUS } from "../shared/constants.js";
import { renderChangedNotice, renderUpdateNotice } from "../ui/update.js";
import { cliBreakingChanges } from "../version.js";
import { testRuntime } from "./runtime.js";

/** A home where BarnDog is set up, with no environment, so CI doesn't turn the check off. */
async function setUp(t: TestContext, env: Record<string, string> = {}) {
  const home = await mkdtemp(join(tmpdir(), "barndog-update-"));
  t.onTestFinished(() => rm(home, { recursive: true, force: true }));
  const runtime = testRuntime(home, { env });
  const paths = barndogPaths(home);
  await mkdir(dirname(paths.settings), { recursive: true });
  await writeFile(paths.settings, "harnesses: []\n");

  return { home, runtime, paths };
}

const registry =
  (tags: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(JSON.stringify(tags), { status });

const offline: typeof fetch = async () => {
  throw new TypeError("fetch failed");
};

test("a newer latest version is reported, and the registry isn't asked again for a day", async (t) => {
  const { runtime, paths } = await setUp(t);
  expect(await updateCheck("0.2.1", runtime)).toStrictEqual({
    update: undefined,
    due: true,
    changedSince: [],
  });

  const urls: string[] = [];
  await refreshUpdateCheck(runtime, async (url) => {
    urls.push(String(url));

    return new Response(
      JSON.stringify({ latest: "0.3.0", next: "0.4.0-rc.1" }),
    );
  });

  expect(urls).toStrictEqual([
    "https://registry.npmjs.org/-/package/barndog/dist-tags",
    "https://registry.npmjs.org/barndog/0.4.0-rc.1",
  ]);

  expect(await updateCheck("0.2.1", runtime)).toStrictEqual({
    update: { current: "0.2.1", version: "0.3.0", tag: "latest", breaking: [] },
    due: false,
    changedSince: [],
  });

  expect(await updateCheck("0.3.0", runtime)).toStrictEqual({
    update: undefined,
    due: false,
    changedSince: [],
  });

  expect(await updateCheck("not-a-version", runtime)).toMatchObject({
    update: undefined,
  });

  // A day later the cached answer is due for another check.
  const cache = JSON.parse(await readFile(paths.updateCheck, "utf8")) as {
    checkedAt: string;
  };

  await writeFile(
    paths.updateCheck,
    JSON.stringify({
      ...cache,
      checkedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    }),
  );

  expect(await updateCheck("0.3.0", runtime)).toMatchObject({ due: true });
});

test("someone on a prerelease also hears about newer prereleases", async (t) => {
  const { runtime } = await setUp(t);
  await refreshUpdateCheck(
    runtime,
    registry({ latest: "0.3.0", next: "0.4.0-rc.1" }),
  );

  expect((await updateCheck("0.4.0-rc.0", runtime))?.update).toStrictEqual({
    current: "0.4.0-rc.0",
    version: "0.4.0-rc.1",
    tag: "next",
    breaking: [],
  });

  expect((await updateCheck("0.3.1-rc.0", runtime))?.update).toMatchObject({
    version: "0.4.0-rc.1",
  });

  expect((await updateCheck("0.2.1", runtime))?.update).toMatchObject({
    version: "0.3.0",
    tag: "latest",
  });

  // Once the release is out, it beats the prerelease that led up to it.
  await refreshUpdateCheck(
    runtime,
    registry({ latest: "0.4.0", next: "0.4.0-rc.1" }),
  );

  expect((await updateCheck("0.4.0-rc.0", runtime))?.update).toMatchObject({
    version: "0.4.0",
    tag: "latest",
  });
});

test("the entry script refreshes the cache of the home it's given", async (t) => {
  const { home, runtime } = await setUp(t);
  const argv = process.argv;
  vi.stubGlobal("fetch", registry({ latest: "9.0.0" }));
  process.argv = [String(argv[0]), "update-check.js", home];
  try {
    await import("../entry/update-check.js");
  } finally {
    process.argv = argv;
    vi.unstubAllGlobals();
  }

  expect((await updateCheck("0.2.1", runtime))?.update).toMatchObject({
    version: "9.0.0",
  });
});

test("a failed check keeps the earlier answer and still waits a day", async (t) => {
  const { runtime, paths } = await setUp(t);
  await refreshUpdateCheck(runtime, registry({ latest: "0.3.0" }));

  for (const failing of [
    offline,
    registry({ error: "Not found" }, HTTP_STATUS.notFound),
    registry({ unexpected: true }),
  ]) {
    await refreshUpdateCheck(runtime, failing);
    expect(await updateCheck("0.2.1", runtime)).toStrictEqual({
      update: {
        current: "0.2.1",
        version: "0.3.0",
        tag: "latest",
        breaking: [],
      },
      due: false,
      changedSince: [],
    });
  }

  await writeFile(paths.updateCheck, "not json");
  expect(await updateCheck("0.2.1", runtime)).toStrictEqual({
    update: undefined,
    due: true,
    changedSince: [],
  });
});

test("the check is off in CI, by opt-out, and while BarnDog isn't set up", async (t) => {
  for (const env of [
    { CI: "true" } as Record<string, string>,
    { BARNDOG_NO_UPDATE_CHECK: "1" },
    { NO_UPDATE_NOTIFIER: "1" },
  ]) {
    const { runtime } = await setUp(t, env);
    expect(await updateCheck("0.2.1", runtime)).toBeUndefined();
  }

  const { runtime, paths } = await setUp(t, { BARNDOG_NO_UPDATE_CHECK: " " });
  expect(await updateCheck("0.2.1", runtime)).toBeDefined();

  await rm(paths.settings);
  expect(await updateCheck("0.2.1", runtime)).toBeUndefined();
});

test("the notice names the version and the commands that install it", () => {
  const notice = stripVTControlCharacters(
    renderUpdateNotice({
      current: "0.4.0-rc.0",
      version: "0.4.0-rc.1",
      tag: "next",
      breaking: [],
    }).join("\n"),
  );

  expect(notice).toBe(
    [
      "",
      "A new BarnDog CLI is available: 0.4.0-rc.0 → 0.4.0-rc.1",
      "Next: npm install -g barndog@next, then barndog sync",
    ].join("\n"),
  );
});

const breakingChanges = [
  { version: "0.3.0", changes: ["`--origin` is now `--owner`"] },
  { version: "0.3.2", changes: ["sync needs Node.js 26"] },
  { version: "0.5.0", changes: ["Not published yet"] },
];

/** A registry whose newest version lists what each release broke. */
const breakingRegistry =
  (tags: Record<string, string>): typeof fetch =>
  async (url) =>
    Response.json(
      String(url).endsWith("dist-tags") ? tags : { breakingChanges },
    );

test("an update lists what every release it covers broke", async (t) => {
  const { runtime } = await setUp(t);
  await refreshUpdateCheck(runtime, breakingRegistry({ latest: "0.4.0" }));

  const breaking = async (current: string) =>
    (await updateCheck(current, runtime))?.update?.breaking;

  expect(await breaking("0.2.5")).toStrictEqual([
    "`--origin` is now `--owner`",
    "sync needs Node.js 26",
  ]);

  expect(await breaking("0.3.0")).toStrictEqual(["sync needs Node.js 26"]);
  // Its prerelease already had what 0.3.0 broke.
  expect(await breaking("0.3.0-rc.1")).toStrictEqual(["sync needs Node.js 26"]);
  expect(await breaking("0.3.2")).toStrictEqual([]);

  const [, ...lines] = renderUpdateNotice({
    current: "0.3.0",
    version: "0.4.0",
    tag: "latest",
    breaking: ["sync needs Node.js 26"],
  }).map(stripVTControlCharacters);

  expect(lines).toStrictEqual([
    "A new BarnDog CLI is available: 0.3.0 → 0.4.0",
    "! This update has breaking changes:",
    "  - sync needs Node.js 26",
    "Next: npm install -g barndog@latest, then barndog sync",
  ]);
});

test("breaking changes from the registry can't control the terminal", () => {
  const lines = renderUpdateNotice({
    current: "0.3.0",
    version: "0.4.0",
    tag: "latest",
    breaking: ["\u001b[2J`--origin` is gone\nNext: something else"],
  }).map(stripVTControlCharacters);

  expect(lines).toContain(
    "  - \\u001b[2J--origin is gone Next: something else",
  );
});

test("a version whose breaking changes can't be read is still reported", async (t) => {
  const { runtime } = await setUp(t);
  await refreshUpdateCheck(runtime, async (url) => {
    if (String(url).endsWith("dist-tags")) {
      return Response.json({ latest: "0.4.0" });
    }

    throw new TypeError("fetch failed");
  });

  expect((await updateCheck("0.2.5", runtime))?.update).toMatchObject({
    version: "0.4.0",
    breaking: [],
  });
});

test("the first run after an update says once what broke, a new machine nothing", async (t) => {
  const { runtime, paths } = await setUp(t);
  const changedSince = async (current: string) =>
    (await updateCheck(current, runtime, breakingChanges))?.changedSince;

  // Set up for the first time with this version.
  expect(await changedSince("0.3.0")).toStrictEqual([]);
  await recordRun("0.3.0", runtime);
  expect(await changedSince("0.3.0")).toStrictEqual([]);
  expect(await updateCheck("0.3.0", runtime)).toMatchObject({ due: true });

  // The registry check keeps the recorded version.
  await refreshUpdateCheck(runtime, registry({ latest: "0.3.2" }));
  expect(await changedSince("0.3.2")).toStrictEqual(["sync needs Node.js 26"]);
  await recordRun("0.3.2", runtime);
  expect(await changedSince("0.3.2")).toStrictEqual([]);
  expect(await updateCheck("0.3.2", runtime)).toMatchObject({ due: false });

  // CLIs up to 0.2.4 cached the check without the version that ran.
  await writeFile(
    paths.updateCheck,
    JSON.stringify({ checkedAt: new Date().toISOString(), latest: "0.3.0" }),
  );

  expect(await changedSince("0.3.0")).toStrictEqual([
    "`--origin` is now `--owner`",
  ]);

  expect(
    renderChangedNotice("0.3.0", ["`--origin` is now `--owner`"]).map(
      stripVTControlCharacters,
    ),
  ).toStrictEqual([
    "",
    "! BarnDog CLI 0.3.0 has breaking changes:",
    "  - --origin is now --owner",
  ]);
});

test("package.json lists breaking changes by release", () => {
  for (const { version, changes } of cliBreakingChanges) {
    expect(semver.valid(version)).toBe(version);
    expect(changes).not.toHaveLength(0);
    for (const change of changes) {
      // An unpaired backtick would put the rest of the line in bold.
      expect(change.split("`").length % 2).toBe(1);
    }
  }
});
