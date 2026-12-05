import { describe, expect, test } from "vitest";
import {
  changeSchema,
  gitConnectionSchema,
  gitPullSchema,
} from "@barndog-ai/api-contract";
import type { FileDiff } from "@barndog-ai/api-contract/collaboration";

import type {
  ChangeDetails,
  CloudWorkingCopyStatus,
  GitWorkingCopyStatus,
  PushResult,
} from "../features/collaboration/results.js";
import {
  renderChange,
  renderChangeDetails,
  renderChanges,
  renderVersionFiles,
  renderVersions,
} from "../ui/changes.js";
import { renderFileDiffs } from "../ui/file-diffs.js";
import {
  renderConflictResolution,
  renderCreatedPackage,
  renderPulledPackage,
  renderPushResult,
  renderUpdatedWorkingCopy,
  renderWorkingCopyStatus,
} from "../ui/working-copy.js";
import { sample } from "./sample.js";

const COMMIT = "a".repeat(40);
const PR_URL = "https://example.test/pr/1";

const diff = (overrides: Partial<FileDiff> = {}): FileDiff => ({
  kind: "modified",
  path: "script.sh",
  binary: false,
  oldExecutable: null,
  newExecutable: null,
  patch: "@@ diff",
  ...overrides,
});

describe("push output", () => {
  const pushes: { name: string; result: PushResult; lines: string[] }[] = [
    {
      name: "published shows the commit",
      result: { branch: "review", commit: COMMIT, published: true },
      lines: ["Pushed to review", COMMIT],
    },
    {
      name: "opened pull request shows its URL",
      result: { branch: "review", commit: COMMIT, opened: true, url: PR_URL },
      lines: ["Pushed review", `Pull request: ${PR_URL}`],
    },
    {
      name: "unopened pull request URL asks you to open it",
      result: { branch: "review", commit: COMMIT, opened: false, url: PR_URL },
      lines: ["Pushed review", `Open the pull request: ${PR_URL}`],
    },
    {
      name: "no URL points to the Git host",
      result: { branch: "review", commit: COMMIT, opened: false, url: null },
      lines: [
        "Pushed review",
        "Open a pull request from this branch on your Git host.",
      ],
    },
    {
      name: "nothing new in a Git workspace",
      result: { unchanged: true },
      lines: ["Package unchanged."],
    },
    {
      name: "nothing new for a GitHub pull request",
      result: { unchanged: true, pull: 4 },
      lines: ["Package unchanged."],
    },
    {
      name: "nothing new for a Suggested Change",
      result: { unchanged: true, proposalId: "p1" },
      lines: ["Package unchanged."],
    },
  ];

  test.each(pushes)("$name", ({ result, lines }) => {
    expect(renderPushResult(result)).toEqual(lines);
  });

  test("a GitHub pull request shows its number, title and URL", () => {
    const pull = sample(gitPullSchema, {
      number: 12,
      title: "Update notes",
      url: PR_URL,
      merged: false,
    });

    expect(renderPushResult(pull)).toEqual([
      "Pull request #12  Update notes",
      PR_URL,
    ]);
  });

  test("a merged GitHub pull request says so", () => {
    const pull = sample(gitPullSchema, { number: 12, merged: true });

    expect(renderPushResult(pull)[0]).toMatch(
      /^Pull request #12 .* \(merged\)$/,
    );
  });

  test("a GitHub connection names its repository and status", () => {
    const connection = sample(gitConnectionSchema, {
      owner: "acme",
      repository: "skills",
      status: "connecting",
    });

    expect(renderPushResult(connection)).toEqual([
      "Connected to acme/skills · connecting",
    ]);
  });

  test("a Suggested Change shows its heading", () => {
    const change = sample(changeSchema, { status: "open" });

    expect(renderPushResult(change)).toEqual(renderChange(change));
  });
});

describe("diff rows", () => {
  const modes: [boolean | null, boolean | null, string][] = [
    [true, false, "modified  script.sh  executable: true → false"],
    [false, true, "modified  script.sh  executable: false → true"],
    [null, true, "modified  script.sh  executable"],
    [null, false, "modified  script.sh"],
    [true, true, "modified  script.sh"],
    [false, false, "modified  script.sh"],
    [true, null, "modified  script.sh"],
    [null, null, "modified  script.sh"],
  ];

  test.each(modes)(
    "mode change %s → %s is shown as %j",
    (oldExecutable, newExecutable, line) => {
      expect(renderFileDiffs([diff({ oldExecutable, newExecutable })])).toEqual(
        [line, "@@ diff"],
      );
    },
  );

  test("binary files are marked and have no patch", () => {
    expect(
      renderFileDiffs([
        diff({ kind: "added", path: "logo.png", patch: "", binary: true }),
      ]),
    ).toEqual(["added  logo.png (binary)"]);
  });

  test("an empty diff says there are no changes", () => {
    expect(renderFileDiffs([])).toEqual(["No changes."]);
  });
});

describe("working status", () => {
  const status: CloudWorkingCopyStatus = {
    root: "/copy",
    name: "review",
    baseVersion: null,
    proposal: null,
    external: null,
    pending: false,
    conflicts: [],
    changes: [],
  };

  const gitStatus: GitWorkingCopyStatus = {
    ...status,
    baseVersion: null,
    baseCommit: "abcdef1234567",
    proposal: null,
    external: null,
    review: null,
  };

  test("a new package with nothing pending says there are no changes", () => {
    expect(renderWorkingCopyStatus(status)).toEqual([
      "review  /copy",
      "Base: new package",
      "No changes.",
    ]);
  });

  test("a published base is shown as its version", () => {
    expect(renderWorkingCopyStatus({ ...status, baseVersion: 3 })).toEqual([
      "review  /copy",
      "Base: v3",
      "No changes.",
    ]);
  });

  test("a Git base commit is shortened", () => {
    expect(renderWorkingCopyStatus(gitStatus)).toEqual([
      "review  /copy",
      "Base: abcdef1",
      "No changes.",
    ]);
  });

  test("a Suggested Change and its GitHub pull request", () => {
    expect(
      renderWorkingCopyStatus({
        ...status,
        baseVersion: 1,
        proposal: { id: "proposal-1", revision: 2 },
        external: {
          connectionId: "c1",
          pull: { number: 4, head: "head-sha" },
        },
      }),
    ).toEqual([
      "review  /copy",
      "Base: v1",
      "Suggested Change: proposal-1  revision 2",
      "GitHub PR #4  head-sha",
      "No changes.",
    ]);
  });

  test("a review branch with a URL", () => {
    expect(
      renderWorkingCopyStatus({
        ...gitStatus,
        review: { branch: "review/1", url: PR_URL },
      }),
    ).toContain(`Review branch: review/1  ${PR_URL}`);
  });

  test("a review branch without a URL shows only the branch", () => {
    expect(
      renderWorkingCopyStatus({
        ...gitStatus,
        review: { branch: "review/1", url: null },
      }),
    ).toContain("Review branch: review/1");
  });

  test("a pending submission and conflicts tell you what to do", () => {
    expect(
      renderWorkingCopyStatus({
        ...status,
        pending: true,
        conflicts: ["SKILL.md", "notes.md"],
      }),
    ).toEqual([
      "review  /copy",
      "Base: new package",
      "Submission awaiting confirmation; retry barndog push.",
      "Conflict: SKILL.md",
      "Conflict: notes.md",
      "No changes.",
    ]);
  });

  test("changed files are listed without their patches", () => {
    expect(
      renderWorkingCopyStatus({
        ...status,
        changes: [
          diff({ path: "SKILL.md", patch: "@@ -1 +1 @@\n-old\n+new" }),
          diff({ kind: "added", path: "run.sh", newExecutable: true }),
        ],
      }),
    ).toEqual([
      "review  /copy",
      "Base: new package",
      "modified  SKILL.md",
      "added  run.sh  executable",
    ]);
  });
});

describe("package files", () => {
  test("text files show their content and binary files are labelled", () => {
    expect(
      renderVersionFiles({
        files: [
          {
            path: "run.sh",
            content: Buffer.from("echo hi").toString("base64"),
            executable: true,
          },
          {
            path: "logo",
            content: Buffer.from([0, 1]).toString("base64"),
            executable: false,
          },
        ],
      }),
    ).toEqual(["run.sh (executable)", "echo hi", "logo", "Binary file"]);
  });

  test("a version with no files prints nothing", () => {
    expect(renderVersionFiles({ files: [] })).toEqual([]);
  });
});

describe("working copy results", () => {
  test("a created package shows only its folder", () => {
    expect(
      renderCreatedPackage({ root: "/new", kind: "skill", name: "review" }),
    ).toEqual(["Working copy: /new"]);
  });

  test("a package pulled at a commit shows it shortened", () => {
    expect(
      renderPulledPackage({ root: "/new", commit: "abcdef123456" }),
    ).toEqual(["Working copy: /new", "Base: abcdef1"]);
  });

  test("a package pulled at a version shows the version", () => {
    expect(renderPulledPackage({ root: "/new", version: 5 })).toEqual([
      "Working copy: /new",
      "Base: v5",
    ]);
  });

  test("an updated Git working copy says how to resolve conflicts", () => {
    expect(
      renderUpdatedWorkingCopy({
        root: "/new",
        commit: "abcdef123456",
        baseVersion: null,
        conflicts: ["file"],
      }),
    ).toEqual([
      "Working copy: /new",
      "Base: abcdef1",
      "Conflict: file; edit and run barndog resolve <path>.",
    ]);
  });

  test("an updated Cloud working copy shows its version", () => {
    expect(
      renderUpdatedWorkingCopy({
        root: "/new",
        baseVersion: 6,
        conflicts: [],
      }),
    ).toEqual(["Working copy: /new", "Base: v6"]);
  });
});

describe("conflict resolution", () => {
  test("the conflicts still left are listed", () => {
    expect(
      renderConflictResolution({
        resolved: "SKILL.md",
        remaining: ["run.sh", "notes.md"],
      }),
    ).toEqual([
      "Resolved: SKILL.md",
      "Still conflicted: run.sh",
      "Still conflicted: notes.md",
    ]);
  });

  test("with none left it points to push", () => {
    expect(
      renderConflictResolution({ resolved: "SKILL.md", remaining: [] }),
    ).toEqual(["Resolved: SKILL.md", "No conflicts left; run barndog push."]);
  });
});

describe("lists", () => {
  test("each version shows its number, commit and publisher", () => {
    expect(
      renderVersions([
        {
          number: 1,
          commit: "abc",
          description: "Initial",
          publishedAt: "2026-01-01T00:00:00.000Z",
          publishedBy: "Alice",
        },
        {
          number: 2,
          commit: "def",
          description: "Second",
          publishedAt: "2026-01-02T00:00:00.000Z",
          publishedBy: "id",
          publisherName: "Bob",
        },
      ]),
    ).toEqual([
      "v1  abc\n  Initial  published by Alice",
      "v2  def\n  Second  published by Bob",
    ]);
  });

  test("no versions says so", () => {
    expect(renderVersions([])).toEqual(["No published versions."]);
  });

  test("each Suggested Change shows its name, status and title", () => {
    const change = sample(changeSchema, {
      name: "review",
      status: "open",
      revision: 2,
      title: "Fix it",
    });

    expect(renderChanges([change])).toEqual([
      `review  open  revision 2\n  ${change.id}  Fix it`,
    ]);
  });

  test("no Suggested Changes says so", () => {
    expect(renderChanges([])).toEqual(["No Suggested Changes."]);
  });
});

describe("change details", () => {
  const change = sample(changeSchema);
  const file = {
    path: "SKILL.md",
    content: Buffer.from("hello").toString("base64"),
    executable: false,
  };

  function detailLines(
    overrides: Partial<
      Pick<ChangeDetails, "names" | "baseVersionNumber" | "baseVersionId">
    >,
  ) {
    return renderChangeDetails({
      ...change,
      names: {},
      baseVersionNumber: undefined,
      files: [file],
      ...overrides,
    });
  }

  test("the author is shown by name when names are known", () => {
    expect(detailLines({ names: { [change.authorId]: "Alice" } })).toContain(
      "Author: Alice",
    );
  });

  test("the author is shown by id when the name is unknown", () => {
    expect(detailLines({})).toContain(`Author: ${change.authorId}`);
  });

  test("a change without a base version is a new package", () => {
    expect(detailLines({ baseVersionId: null })).toContain("Base: new package");
  });

  test("a base version without a number shows its id", () => {
    expect(detailLines({ baseVersionId: change.baseVersionId })).toContain(
      `Base: ${change.baseVersionId}`,
    );
  });

  test("a base version number is preferred over its id", () => {
    expect(
      detailLines({
        baseVersionId: change.baseVersionId,
        baseVersionNumber: 4,
      }),
    ).toContain("Base: v4");
  });

  test("files follow the details, after a blank line", () => {
    expect(detailLines({}).slice(-3)).toEqual(["", "SKILL.md", "hello"]);
  });

  for (const [status, title] of [
    ["open", "Suggested Change"],
    ["merged", "Published"],
  ] as const) {
    test(`a ${status} change's heading says ${title}`, () => {
      const lines = renderChange({ ...change, status });

      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(`${title}  ${change.id}`);
    });
  }
});
