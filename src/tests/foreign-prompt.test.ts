import select from "@inquirer/select";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, assert, beforeEach, expect, test, vi } from "vitest";

import { readSettings } from "../config/settings.js";
import type {
  ForeignChoice,
  ForeignClash,
} from "../features/environment/foreign-names.js";
import type { ReplacedAsset } from "../features/adoption/adopt.js";
import type { NativeScan } from "../features/adoption/scan.js";
import { createProgram } from "../program.js";
import { foreignPrompt } from "../ui/clash.js";
import { runSetup } from "../ui/onboarding.js";
import { testRuntime } from "./runtime.js";

vi.mock("@inquirer/select", () => ({ default: vi.fn() }));

beforeEach(() => {
  vi.mocked(select).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

const clash: ForeignClash = {
  kind: "skill",
  name: "apple-design",
  asset: {
    id: "a1",
    name: "apple-design",
    origin: { type: "org", slug: "acme" },
  },
  places: [
    { harness: "claude", location: "/home/test/.claude/skills/apple-design" },
  ],
  keys: ["claude/skill/apple-design"],
  rename: "org-acme-apple-design",
};

/** The choices the prompt offered, and what it did with an answer of `answer`. */
async function offered(
  answer: ForeignChoice,
  options: { clash?: ForeignClash; adoptable?: string[] } = {},
) {
  vi.mocked(select).mockResolvedValue(answer);
  const adopted: ReplacedAsset[] = [];
  const choice = await foreignPrompt({
    adoptable: async () => new Set(options.adoptable ?? []),
    adopt: (asset) => adopted.push(asset),
  })(options.clash ?? clash);

  const choices = (
    vi.mocked(select).mock.lastCall?.[0].choices as {
      value: ForeignChoice;
      name: string;
    }[]
  ).map((item) => [item.value, item.name]);

  return { choice, choices, adopted };
}

test("the prompt offers rename, adopt and skip, in that order", async () => {
  const { choice, choices, adopted } = await offered("adopt-existing", {
    adoptable: ["claude/skill/apple-design"],
  });

  expect(choices).toStrictEqual([
    ["rename-incoming", "Install org's as org-acme-apple-design"],
    ["adopt-existing", "Let BarnDog manage yours"],
    ["skip-incoming", "Don't install org's"],
  ]);

  expect(choice).toBe("adopt-existing");
  expect(adopted).toStrictEqual([
    {
      id: "a1",
      kind: "skill",
      name: "apple-design",
      origin: "org",
      keys: ["claude/skill/apple-design"],
    },
  ]);
});

test("the prompt leaves out a rename that's taken and an adoption BarnDog can't do", async () => {
  const { choice, choices, adopted } = await offered("skip-incoming", {
    clash: { ...clash, rename: undefined },
  });

  expect(choices).toStrictEqual([["skip-incoming", "Don't install org's"]]);
  expect(choice).toBe("skip-incoming");
  expect(adopted).toStrictEqual([]);
});

test("barndog sync adopts what the prompt chose once the sync is done", async (t) => {
  const home = await realpath(
    await mkdtemp(join(tmpdir(), "barndog-foreign-")),
  );

  t.onTestFinished(() => rm(home, { recursive: true, force: true }));
  await runSetup({
    runtime: testRuntime(home),
    local: true,
    restart: true,
    interactive: true,
    detected: [],
    write: () => {},
    confirmRestart: async () => true,
    confirmApply: async () => true,
    choose: async () => ["claude"],
  });

  const settings = await readSettings(home);
  assert(settings?.localWorkspace);
  for (const [root, path] of [
    [settings.localWorkspace.path, "org/skills/notes/SKILL.md"],
    [home, ".claude/skills/notes/SKILL.md"],
  ] as const) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(
      join(root, path),
      "---\nname: notes\ndescription: Notes\n---\n\nNotes.\n",
    );
  }

  const scan: NativeScan = {
    assets: [
      {
        key: "claude/skill/notes",
        harness: "claude",
        kind: "skill",
        name: "notes",
        description: "Notes",
        location: join(home, ".claude/skills/notes"),
        sameName: [],
        identical: true,
        notes: [],
        values: [],
        queryParameters: [],
      },
    ],
    skipped: [],
  };

  vi.mocked(select).mockResolvedValue("adopt-existing");
  const adopted: (readonly string[])[] = [];
  await createProgram({
    runtime: testRuntime(home),
    interactive: true,
    write: () => {},
    scanNative: async () => scan,
    adoptNative: async (keys) => {
      adopted.push(keys);

      return {
        id: "a1",
        adopted: [],
        backup: join(home, ".barndog/adoptions/a1"),
        notes: [],
        signIn: [],
        values: [],
        events: [],
        canShare: false,
      };
    },
  }).parseAsync(["sync"], { from: "user" });

  expect(adopted).toStrictEqual([["claude/skill/notes"]]);
});
