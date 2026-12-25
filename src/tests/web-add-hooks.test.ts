import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveSettings } from "../config/settings.js";
import { CliError } from "../errors.js";
import { fetchRemote, type RemoteRepo } from "../features/imports/remote.js";
import { GIT_MODE } from "../features/workspace/snapshot.js";
import { addPackages, previewAdd } from "../ui/web/add.js";
import type { RuntimeContext } from "../runtime.js";
import { packages } from "./cloud.js";
import { testRuntime } from "./runtime.js";

vi.mock("../features/imports/remote.js", async (original) => ({
  ...(await original<typeof import("../features/imports/remote.js")>()),
  fetchRemote: vi.fn(),
}));

const id = "8f1c2e4a-3b5d-4e6f-8a9b-0c1d2e3f4a5b";
const url = "https://example.test/hooks.git";

let home: string;
let runtime: RuntimeContext;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "barndog-web-hooks-"));
  runtime = testRuntime(home, { env: { ...process.env, HOME: home } });
});

afterEach(async () => {
  vi.mocked(fetchRemote).mockReset();
  await rm(home, { recursive: true, force: true });
});

function remote(files: { path: string; text: string }[]): RemoteRepo {
  const blobs = new Map<string, Buffer>();
  const entries = files.map((file) => {
    const data = Buffer.from(file.text);
    const hash = createHash("sha1").update(data).digest("hex");
    blobs.set(hash, data);

    return { path: file.path, hash, mode: GIT_MODE.file };
  });

  return {
    url,
    ref: null,
    commit: "a".repeat(40),
    path: "",
    blobs,
    snapshot: {
      entries,
      readBlobs: async (hashes) =>
        new Map(hashes.map((hash) => [hash, blobs.get(hash)!])),
    },
  };
}

/** A repo with one packaged Hook per root, each renamed after its root. */
function packagedHooks(roots: string[]) {
  return remote(
    roots.flatMap((root) =>
      packages.hook.map((file) => ({
        path: `${root}/${file.path}`,
        text: Buffer.from(file.content, "base64")
          .toString("utf8")
          .replaceAll("release-notes", `${root}-hook`),
      })),
    ),
  );
}

function serve(repo: RemoteRepo) {
  vi.mocked(fetchRemote).mockImplementation(async (_, __, use) => use(repo));
}

async function localWorkspace() {
  const folder = join(home, ".barndog", "workspace");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "barndog.yaml"),
    `version: 1\nworkspaceId: ${id}\nname: Local\nteams: {}\nrepositories: {}\noptional: []\n`,
  );

  await saveSettings(
    {
      harnesses: ["claude"],
      localWorkspace: { path: folder, workspaceId: id },
    },
    home,
  );

  return folder;
}

test("previewing a repo lists its packaged Hooks, fetched without prompting", async () => {
  serve(packagedHooks(["one", "two"]));

  const preview = await previewAdd("hook", url, runtime);
  expect(preview.folder).toBe(false);
  expect(preview.candidates.map((c) => c.name).sort()).toStrictEqual([
    "one-hook",
    "two-hook",
  ]);

  expect(vi.mocked(fetchRemote).mock.calls[0]?.[1]).toStrictEqual({
    allowPrompt: false,
  });
});

test("a repo with hook scripts but no packaged Hook points to the terminal", async () => {
  serve(
    remote([
      {
        path: ".claude/settings.json",
        text: JSON.stringify({
          hooks: {
            Stop: [
              { hooks: [{ type: "command", command: "sh scripts/stop.sh" }] },
            ],
          },
        }),
      },
      { path: "scripts/stop.sh", text: "echo stop\n" },
    ]),
  );

  await expect(previewAdd("hook", url, runtime)).rejects.toSatisfy(
    (error) =>
      error instanceof CliError && error.hint === `barndog hooks add ${url}`,
  );
});

test("adding a chosen Hook from a repo adds only that one", async () => {
  const workspace = await localWorkspace();
  serve(packagedHooks(["one", "two"]));

  const report = await addPackages(
    { kind: "hook", source: url, only: ["two-hook"], updates: "fork" },
    runtime,
  );

  expect(report.lines.join("\n")).toContain("two-hook");
  expect(await readdir(join(workspace, "org", "hooks"))).toStrictEqual([
    "two-hook",
  ]);
});
