import input from "@inquirer/input";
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
import type { ForeignClash } from "../features/environment/foreign-names.js";
import type { NativeAsset, NativeScan } from "../features/adoption/scan.js";
import type { SetAsideTarget } from "../features/adoption/set-aside.js";
import { createProgram } from "../program.js";
import { foreignPrompt, promptClash } from "../ui/clash.js";
import { runSetup } from "../ui/onboarding.js";
import { pickOne } from "../ui/pick.js";
import { testRuntime } from "./runtime.js";

vi.mock("@inquirer/select", () => ({ default: vi.fn() }));
vi.mock("../ui/pick.js", async (original) => ({
  ...(await original<typeof import("../ui/pick.js")>()),
  pickOne: vi.fn(),
}));

vi.mock("@inquirer/input", () => ({ default: vi.fn() }));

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
  rename: "org-apple-design",
  nameProblem: async () => undefined,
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

const scanOf =
  (...assets: NativeAsset[]) =>
  async (): Promise<NativeScan> => ({ assets, skipped: [] });

/** Answers the prompt in turn, and returns what it offered, printed and passed on. */
async function offered(
  answers: string[],
  options: {
    clash?: ForeignClash;
    scan?: () => Promise<NativeScan>;
    saved?: boolean;
  } = {},
) {
  for (const answer of answers) {
    vi.mocked(select).mockResolvedValueOnce(answer);
  }

  const adopted: string[] = [];
  const setAside: SetAsideTarget[] = [];
  const choice = await foreignPrompt({
    saved: options.saved ?? true,
    scanNative: options.scan ?? scanOf(),
    adopt: (keys) => adopted.push(...keys),
    setAside: (target) => setAside.push(target),
    runtime: testRuntime("/home/test", { platform: "linux" }),
  })(options.clash ?? clash);

  const [first, second] = vi
    .mocked(select)
    .mock.calls.map(
      ([config]) =>
        config.choices as unknown as { name: string; description: string }[],
    );

  return {
    choice,
    choices: first?.map((item) => item.name.split(/ {2,}/)),
    descriptions: first?.map((item) => item.description),
    versions: second?.map((item) => [item.name, item.description]),
    adopted,
    setAside,
    printed: vi.mocked(console.log).mock.calls.flat().join("\n"),
  };
}

test("each choice says what happens to both copies", async () => {
  const { choice, choices, descriptions, adopted, printed } = await offered(
    ["adopt-existing"],
    { clash: { ...clash, keptIn: ["cursor"] }, scan: scanOf(own("claude")) },
  );

  expect(printed).toBe(
    [
      "",
      "! You already have a Skill named apple-design, and org shares one too",
      "  Yours  Claude Code  ~/.claude/skills/apple-design",
      "  Org's  Cursor       Skill installed by BarnDog",
      "",
    ].join("\n"),
  );

  expect(choices).toStrictEqual([
    ["Keep both", "org's is renamed, yours stays as it is"],
    ["Use mine", "yours goes in all your tools, org's is disabled"],
    ["Use org's", "org's goes in all your tools, yours is backed up"],
    ["Leave mine alone", "yours stays only where it is, org's is disabled"],
  ]);

  expect(descriptions).toStrictEqual([
    "You choose the new name for org's next.",
    "BarnDog manages yours from now on, on this machine only. To go back: barndog restore apple-design",
    "Yours moves to a backup folder. To get it back: barndog restore apple-design",
    "Org's is removed from Cursor. To get it back: barndog skills enable apple-design --origin org",
  ]);

  expect(choice).toBe("adopt-existing");
  expect(adopted).toStrictEqual(["claude/skill/apple-design"]);
});

test("keeping both asks for the new name", async () => {
  vi.mocked(input).mockResolvedValueOnce("their-design");
  const { choice, printed } = await offered(["rename"]);

  expect(vi.mocked(input).mock.lastCall?.[0]).toMatchObject({
    message: "Install org's as:",
    default: "org-apple-design",
  });

  expect(choice).toStrictEqual({ rename: "incoming", as: "their-design" });
  expect(printed).toContain("Saved.");
});

test("using the workspace's passes on every place that has yours", async () => {
  const { choice, setAside } = await offered(["set-aside-existing"], {
    clash: inBoth,
  });

  expect(choice).toBe("set-aside-existing");
  expect(setAside).toStrictEqual([
    {
      asset: { id: "a1", kind: "skill", name: "apple-design", origin: "org" },
      name: "apple-design",
      harnesses: ["claude", "cursor"],
    },
  ]);
});

test("identical copies are adopted together; different ones need a version to keep", async () => {
  const same = await offered(["adopt-existing"], {
    clash: inBoth,
    scan: scanOf(own("claude"), own("cursor")),
  });

  expect(same.adopted).toStrictEqual(inBoth.keys);

  vi.mocked(select).mockReset();
  const { adopted, versions } = await offered(
    ["adopt-existing", "cursor/skill/apple-design"],
    {
      clash: inBoth,
      scan: scanOf(
        own("claude", { identical: false }),
        own("cursor", { identical: false }),
      ),
    },
  );

  expect(vi.mocked(select).mock.lastCall?.[0].message).toMatch(
    /different versions/,
  );

  expect(versions).toStrictEqual([
    [
      "Claude Code's",
      "~/.claude/skills/apple-design. barndog restore apple-design brings every version back.",
    ],
    [
      "Cursor's",
      "~/.cursor/skills/apple-design. barndog restore apple-design brings every version back.",
    ],
  ]);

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
    scanOf(),
    "~/.claude/skills/apple-design isn't a Skill BarnDog can read.",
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
    const { choice, choices, descriptions, printed } = await offered(
      ["skip-incoming"],
      { scan },
    );

    expect(choices?.map(([name]) => name)).toStrictEqual([
      "Keep both",
      "Use org's",
      "Leave mine alone",
    ]);

    expect(descriptions?.at(-1)).toBe(
      "To install org's later: barndog skills enable apple-design --origin org",
    );

    expect(printed).toContain(
      `BarnDog can't use yours in every tool: ${reason}`,
    );

    expect(printed).toContain("Saved.");
    expect(choice).toBe("skip-incoming");
  },
);

test("with --config, answers apply to one run, so nothing claims to be saved or moves yours", async () => {
  const { choices, printed } = await offered(["skip-incoming"], {
    saved: false,
    scan: scanOf(own("claude")),
  });

  expect(choices?.map(([name]) => name)).toStrictEqual([
    "Keep both",
    "Leave mine alone",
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
      nameProblem: async () => undefined,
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

test("barndog restore offers what can come back when no name is given", async () => {
  vi.mocked(pickOne).mockResolvedValueOnce("mcp/docs");
  const restoreOriginal = vi.fn(async () => ({ restored: [], disabled: [] }));
  await createProgram({
    runtime: testRuntime("/home/test"),
    interactive: true,
    write: () => {},
    listRestorable: async () => [
      {
        key: "mcp/docs",
        kind: "mcp",
        name: "docs",
        harnesses: ["claude", "cursor"],
        createdAt: "2026-01-02T03:04:05.000Z",
      },
    ],
    restoreOriginal,
  }).parseAsync(["restore", "--force"], { from: "user" });

  expect(vi.mocked(pickOne).mock.lastCall?.[1]).toStrictEqual([
    {
      name: "docs",
      value: "mcp/docs",
      columns: ["MCP server", "Claude Code and Cursor", "managed by BarnDog"],
    },
  ]);

  expect(restoreOriginal).toHaveBeenCalledWith({
    name: "mcp/docs",
    force: true,
  });
});
