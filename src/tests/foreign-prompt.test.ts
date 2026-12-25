import select from "@inquirer/select";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  afterEach,
  assert,
  beforeEach,
  expect,
  test,
  vi,
  type TestContext,
} from "vitest";

import { readSettings } from "../config/settings.js";
import type {
  ForeignChoice,
  ForeignClash,
} from "../features/environment/foreign-names.js";
import type { NativeAsset, NativeScan } from "../features/adoption/scan.js";
import { createProgram } from "../program.js";
import { foreignPrompt, promptClash } from "../ui/clash.js";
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
  harnesses: ["claude", "cursor"],
  places: [
    { harness: "claude", location: "/home/test/.claude/skills/apple-design" },
  ],
  keptIn: [],
  keys: ["claude/skill/apple-design"],
  rename: "org-acme-apple-design",
};

/** The developer's own apple-design in one tool, as a scan finds it. */
const own = (
  harness: "claude" | "cursor",
  overrides: Partial<NativeAsset> = {},
): NativeAsset => ({
  key: `${harness}/skill/apple-design`,
  harness,
  kind: "skill",
  name: "apple-design",
  description: "",
  location: `/home/test/.${harness}/skills/apple-design`,
  sameName: [],
  identical: true,
  notes: [],
  values: [],
  queryParameters: [],
  ...overrides,
});

const inBoth: ForeignClash = {
  ...clash,
  places: [
    ...clash.places,
    { harness: "cursor", location: "/home/test/.cursor/skills/apple-design" },
  ],
  keys: ["claude/skill/apple-design", "cursor/skill/apple-design"],
};

type Offered = {
  value: ForeignChoice;
  name: string;
  description: string;
}[];

/** What the prompt offered and printed, and what it did with an answer of `answer`. */
async function offered(
  answer: ForeignChoice,
  options: {
    clash?: ForeignClash;
    scan?: () => Promise<NativeScan>;
    saved?: boolean;
  } = {},
) {
  vi.mocked(select).mockResolvedValueOnce(answer);
  const adopted: string[] = [];
  const nothing = async () => ({ assets: [], skipped: [] });
  const choice = await foreignPrompt({
    saved: options.saved ?? true,
    scanNative: options.scan ?? nothing,
    adopt: (keys) => adopted.push(...keys),
  })(options.clash ?? clash);

  const choices = vi.mocked(select).mock.calls[0]?.[0]
    .choices as unknown as Offered;

  return {
    choice,
    choices: choices.map((item) => [item.value, item.name]),
    descriptions: choices.map((item) =>
      stripVTControlCharacters(item.description),
    ),
    adopted,
    printed: stripVTControlCharacters(
      vi.mocked(console.log).mock.calls.flat().join("\n"),
    ),
  };
}

test("the prompt offers rename, adopt and skip, in that order", async () => {
  const { choice, choices, adopted } = await offered("adopt-existing", {
    scan: async () => ({ assets: [own("claude")], skipped: [] }),
  });

  expect(choices).toStrictEqual([
    ["rename-incoming", "Install org's as org-acme-apple-design"],
    ["adopt-existing", "Let BarnDog manage yours"],
    ["skip-incoming", "Don't install org's"],
  ]);

  expect(choice).toBe("adopt-existing");
  expect(adopted).toStrictEqual(["claude/skill/apple-design"]);
});

test("identical copies are adopted together; different ones need a version to keep", async () => {
  const same = await offered("adopt-existing", {
    clash: inBoth,
    scan: async () => ({ assets: [own("claude"), own("cursor")], skipped: [] }),
  });

  expect(same.adopted).toStrictEqual(inBoth.keys);

  vi.mocked(select).mockReset();
  vi.mocked(select)
    .mockResolvedValueOnce("adopt-existing")
    .mockResolvedValueOnce("cursor/skill/apple-design");

  const adopted: string[] = [];
  await foreignPrompt({
    saved: true,
    scanNative: async () => ({
      assets: [
        own("claude", { identical: false }),
        own("cursor", { identical: false }),
      ],
      skipped: [],
    }),
    adopt: (keys) => adopted.push(...keys),
  })(inBoth);

  const question = vi.mocked(select).mock.lastCall?.[0];
  expect(question?.message).toMatch(/different versions/);
  expect(
    (question?.choices as { name: string }[]).map((item) => item.name),
  ).toStrictEqual(["Claude Code's", "Cursor's"]);

  expect(adopted).toStrictEqual(["cursor/skill/apple-design"]);
});

test.each([
  [
    "the scan's own reason",
    async () => ({
      assets: [],
      skipped: [
        {
          harness: "claude" as const,
          kind: "skill" as const,
          name: "apple-design",
          location: "/home/test/.claude/skills/apple-design",
          reason: "Your local folder already has a Skill named apple-design.",
        },
      ],
    }),
    "Your local folder already has a Skill named apple-design.",
  ],
  [
    "that it isn't a Skill, when the scan passed over it",
    async () => ({ assets: [], skipped: [] }),
    "/home/test/.claude/skills/apple-design isn't a Skill BarnDog can read.",
  ],
  [
    "what stopped the scan",
    async () => {
      throw new Error("scan failed");
    },
    "scan failed",
  ],
])(
  "an adoption BarnDog can't do isn't offered, and the prompt says %s",
  async (_, scan, reason) => {
    const { choice, choices, adopted, printed } = await offered(
      "skip-incoming",
      { clash: { ...clash, rename: undefined }, scan },
    );

    expect(choices).toStrictEqual([["skip-incoming", "Don't install org's"]]);
    expect(printed).toContain(`BarnDog can't manage yours: ${reason}`);
    expect(printed).toContain("Saved.");
    expect(choice).toBe("skip-incoming");
    expect(adopted).toStrictEqual([]);
  },
);

test("the choices say what happens to a copy that works in another tool", async () => {
  const { choices, descriptions } = await offered("skip-incoming", {
    clash: { ...clash, keptIn: ["cursor"] },
  });

  expect(choices.at(-1)).toStrictEqual(["skip-incoming", "Disable org's"]);
  expect(descriptions).toStrictEqual([
    "Yours stays as it is. org's is renamed in Cursor too.",
    "Yours stays as it is. org's is removed from Cursor.",
  ]);
});

test("with --config, answers apply to one run, so nothing claims to be saved or adopts", async () => {
  const { choices, printed } = await offered("skip-incoming", {
    saved: false,
    scan: async () => ({ assets: [own("claude")], skipped: [] }),
  });

  expect(choices.map(([value]) => value)).toStrictEqual([
    "rename-incoming",
    "skip-incoming",
  ]);

  expect(printed).toContain("which --config never does");
  expect(printed).toContain("For this run only");
  expect(printed).not.toContain("Saved.");

  vi.mocked(console.log).mockClear();
  vi.mocked(select).mockResolvedValueOnce("skip-incoming");
  const asset = {
    kind: "skill" as const,
    name: "notes",
    installed: false,
  };

  await promptClash(
    {
      kind: "skill",
      name: "notes",
      installed: { ...asset, id: "1", origin: { type: "org" } },
      incoming: { ...asset, id: "2", origin: { type: "team", slug: "web" } },
      installedRename: "org-notes",
      incomingRename: "team-web-notes",
    },
    { saved: false },
  );

  expect(vi.mocked(console.log).mock.calls.flat().join("\n")).toContain(
    "For this run only",
  );
});

/** A machine whose local folder and Claude Code both have a Skill `notes`. */
async function localMachine(t: TestContext) {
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

  return home;
}

test("barndog sync adopts what the prompt chose once the sync is done", async (t) => {
  const home = await localMachine(t);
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
        replaced: [],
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

test("enabling a tool offers to adopt what that tool has, before the tool is saved", async (t) => {
  const home = await localMachine(t);
  await rename(join(home, ".claude/skills"), join(home, ".cursor-skills"));
  const run = (args: string[]) =>
    createProgram({
      runtime: testRuntime(home),
      interactive: true,
      write: () => {},
    }).parseAsync(args, { from: "user" });

  await run(["sync"]);
  await mkdir(join(home, ".cursor"), { recursive: true });
  await rename(join(home, ".cursor-skills"), join(home, ".cursor/skills"));

  vi.mocked(select).mockResolvedValueOnce("skip-incoming");
  await run(["harnesses", "enable", "cursor"]);

  const choices = vi.mocked(select).mock.lastCall?.[0].choices as {
    value: string;
  }[];

  // The local folder has notes itself, and the prompt found that out in Cursor.
  expect(choices.map((choice) => choice.value)).not.toContain("adopt-existing");
  expect(
    stripVTControlCharacters(
      vi.mocked(console.log).mock.calls.flat().join("\n"),
    ),
  ).toContain("Your local folder already has a Skill named notes.");
});

test("barndog sync --config asks for one run and saves nothing", async (t) => {
  const home = await localMachine(t);
  const config = join(home, "once.yaml");
  await copyFile(join(home, ".barndog/config.yaml"), config);
  const before = await readFile(config, "utf8");
  vi.mocked(select).mockResolvedValue("skip-incoming");

  await createProgram({
    runtime: testRuntime(home),
    interactive: true,
    write: () => {},
  }).parseAsync(["sync", "--config", config], { from: "user" });

  expect(
    stripVTControlCharacters(
      vi.mocked(console.log).mock.calls.flat().join("\n"),
    ),
  ).toContain("For this run only");

  expect(await readFile(join(home, ".barndog/config.yaml"), "utf8")).toBe(
    before,
  );
});
