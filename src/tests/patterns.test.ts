import { join, sep } from "node:path";
import { testRuntime } from "./runtime.js";
import { describe, expect, test } from "vitest";
import type { Command } from "commander";

import {
  cloudOnlyCommands,
  commandNeeds,
  sharedSourceCommands,
} from "../commands/availability.js";
import { SESSION_TOKEN } from "../features/auth/credentials.js";
import { hasConflictMarkers } from "../features/collaboration/workspace.js";
import { withoutCopyNumber } from "../features/environment/names.js";
import {
  checkRepositoryUrl,
  gitReason,
  parseLsRemote,
  parseRemoteHead,
  UNKNOWN_IDENTITY,
} from "../features/workspace/git.js";
import { commandEnd, lineLayout } from "../ui/wrap.js";
import { firstUrl } from "../features/workspace/publish.js";
import { NOT_A_REPOSITORY } from "../features/repositories/context.js";
import { oneLine } from "../features/knowledge/index.js";
import {
  plainCommand,
  scriptLike,
  scriptPath,
} from "../features/imports/discover.js";
import { expandHome, looksLocal } from "../features/imports/folder.js";
import {
  embeddedVariable,
  envName,
  looksSecret,
  variableName,
} from "../features/mcps/import.js";
import { parseLocation } from "../features/imports/remote.js";
import { commandPaths } from "../features/adoption/scan.js";
import { bracedReferences } from "../harnesses/opencode.js";
import { hookSettingsOwner } from "../harnesses/registry.js";
import {
  POSIX_RENAME,
  POWERSHELL_READ,
  POWERSHELL_WRITE,
} from "../harnesses/read-renamed-variables.js";
import {
  CONSTANT_CASE,
  GIT_OBJECT_ID,
  MCP_NAME,
  NAME,
  POSITIVE_INTEGER,
  setYamlName,
  slugify,
  splitFrontMatter,
  splitOrigin,
  UUID_V4,
  VARIABLE_NAME,
  validMcpName,
  words,
  yamlName,
} from "../shared/patterns.js";
import { createProgram } from "../program.js";
import { WINDOWS_DEVICE_NAME } from "../platform.js";
import { PLAIN_WORD } from "../shared/shell.js";
import { fieldLabel, safe, truncate } from "../ui/format.js";

const sha1 = "3f786850e387550fdab836ed7e6dc881de23001b";
const sha256 = `${sha1}${"0".repeat(24)}`;

describe("shared identifier patterns", () => {
  test.each([
    ["729b9d5a-4a8c-4aa7-9b8d-975a55ac373e", true],
    ["729B9D5A-4A8C-4AA7-9B8D-975A55AC373E", true],
    ["729b9d5a-4a8c-1aa7-9b8d-975a55ac373e", false], // version 1
    ["729b9d5a-4a8c-4aa7-cb8d-975a55ac373e", false], // wrong variant
    ["729b9d5a4a8c4aa79b8d975a55ac373e", false],
    [" 729b9d5a-4a8c-4aa7-9b8d-975a55ac373e", false],
    ["", false],
  ])("UUID_V4 %j → %s", (value, expected) => {
    expect(UUID_V4.test(value)).toBe(expected);
  });

  test.each([
    [sha1, true],
    [sha1.toUpperCase(), false],
    [sha1.slice(1), false],
    [sha256, false],
    [`${sha1}\n`, false],
  ])("GIT_OBJECT_ID %j → %s", (value, expected) => {
    expect(GIT_OBJECT_ID.test(value)).toBe(expected);
  });

  test.each([
    ["code-review", true],
    ["team2", true],
    ["a", true],
    ["-a", false],
    ["a-", false],
    ["a--b", false],
    ["Code", false],
    ["a_b", false],
    ["", false],
  ])("NAME %j → %s", (value, expected) => {
    expect(NAME.test(value)).toBe(expected);
  });

  test.each([
    ["my_server", true],
    ["GitHub", true],
    ["code-review", true],
    ["a--b_", true],
    ["-start", true],
    ["my server", false],
    ["my.server", false],
    ["../escape", false],
    ["sérveur", false],
    ["", false],
  ])("MCP_NAME %j → %s", (value, expected) => {
    expect(MCP_NAME.test(value)).toBe(expected);
  });

  test.each([
    ["a".repeat(64), true],
    ["a".repeat(65), false],
    ["My_Server", true],
  ])("validMcpName %j → %s", (value, expected) => {
    expect(validMcpName(value)).toBe(expected);
  });

  test.each([
    ["1", true],
    ["20", true],
    ["0", false],
    ["01", false],
    ["1.5", false],
    ["-1", false],
    ["", false],
  ])("POSITIVE_INTEGER %j → %s", (value, expected) => {
    expect(POSITIVE_INTEGER.test(value)).toBe(expected);
  });

  test.each([
    ["API_KEY", true],
    ["KNOWLEDGE_NOT_FOUND", true],
    ["A", true],
    ["Api_key", false],
    ["_API", false],
    ["1API", false],
  ])("CONSTANT_CASE %j → %s", (value, expected) => {
    expect(CONSTANT_CASE.test(value)).toBe(expected);
  });

  test.each([
    ["API_KEY", true],
    ["api_key", true],
    ["_TOKEN2", true],
    ["a", true],
    ["2TOKEN", false],
    ["API-KEY", false],
    ["", false],
  ])("VARIABLE_NAME %j → %s", (value, expected) => {
    expect(new RegExp(`^${VARIABLE_NAME.source}$`).test(value)).toBe(expected);
  });

  test.each([
    ["a".repeat(43), true],
    ["aZ09_-".repeat(7) + "a", true],
    ["a".repeat(42), false],
    ["a".repeat(44), false],
    ["a".repeat(42) + "+", false],
  ])("SESSION_TOKEN %j → %s", (value, expected) => {
    expect(SESSION_TOKEN.test(value)).toBe(expected);
  });

  test.each([
    ["Team A/Review!", "team-a-review"],
    ["my--hook", "my-hook"],
    ["--a--", "a"],
    ["dev-1F2e", "dev-1f2e"],
    ["!!!", ""],
    ["", ""],
  ])("slugify %j → %j", (value, expected) => {
    expect(slugify(value)).toBe(expected);
    if (expected) {
      expect(NAME.test(expected)).toBe(true);
    }
  });

  test.each([
    ["org", { type: "org" }],
    ["team/review", { type: "team", value: "review" }],
    ["team:review", { type: "team", value: "review" }],
    ["repo/a/b", { type: "repo", value: "a/b" }],
    ["dev/", { type: "dev", value: "" }],
  ])("splitOrigin %j", (value, expected) => {
    expect(splitOrigin(value)).toEqual(expected);
  });
});

describe("front matter and the name line", () => {
  test.each([
    [
      "---\nname: a\n---\nBody\n",
      { open: "---\n", yaml: "name: a", close: "\n---\n", body: "Body\n" },
    ],
    [
      "﻿---\r\nname: a\r\n---\r\nBody",
      {
        open: "﻿---\r\n",
        yaml: "name: a",
        close: "\r\n---\r\n",
        body: "Body",
      },
    ],
    [
      "---\nname: a\n---",
      { open: "---\n", yaml: "name: a", close: "\n---", body: "" },
    ],
    [
      "---\na: 1\n---\nb\n---\n",
      { open: "---\n", yaml: "a: 1", close: "\n---\n", body: "b\n---\n" },
    ],
  ])("splitFrontMatter %j", (text, expected) => {
    expect(splitFrontMatter(text)).toEqual(expected);
  });

  test.each([
    "name: a\n",
    "---\nname: a\n",
    "text\n---\nname: a\n---\n",
    "--- \nname: a\n---\n",
  ])("splitFrontMatter without front matter %j", (text) => {
    expect(splitFrontMatter(text)).toBeNull();
  });

  test.each([
    ["name: old\ndescription: x", "name: new\ndescription: x"],
    ["description: x\nname : old", "description: x\nname: new"],
    ["description: x", "name: new\ndescription: x"],
    ["meta:\n  name: inner", "name: new\nmeta:\n  name: inner"],
    ["name: a\nname: b", "name: new\nname: b"],
    ["names: list\nname: old", "names: list\nname: new"],
  ])("setYamlName %j", (yaml, expected) => {
    expect(setYamlName(yaml, "new")).toBe(expected);
  });

  test("setYamlName writes replacement patterns literally", () => {
    expect(setYamlName("name: old", "$&")).toBe("name: $&");
  });

  test.each([
    ["name: code-review\ndescription: x", "code-review"],
    ["description: x\nname : review", "review"],
    ["name:\tspaced  # comment", "spaced"],
    ["name: a\nname: b", "a"],
    ["names: list\nname: real", "real"],
    ["name:", undefined],
    ["name:\n  nested", undefined],
    ["meta:\n  name: inner", undefined],
    ["description: x", undefined],
  ])("yamlName %j → %j", (yaml, expected) => {
    expect(yamlName(yaml)).toBe(expected);
  });
});

describe("Git output", () => {
  test.each([
    [
      `ref: refs/heads/main\tHEAD\n${sha1}\tHEAD\n`,
      { branch: "main", commit: sha1 },
    ],
    [
      `ref: refs/heads/release/1.0\tHEAD\n${sha1}\tHEAD`,
      { branch: "release/1.0", commit: sha1 },
    ],
    ["", null],
  ])("parseRemoteHead %j", (output, expected) => {
    expect(parseRemoteHead(output, "url")).toEqual(expected);
  });

  test("parseRemoteHead refuses SHA-256 repositories", () => {
    expect(() =>
      parseRemoteHead(`ref: refs/heads/main\tHEAD\n${sha256}\tHEAD\n`, "url"),
    ).toThrow(/SHA-256/);
  });

  test.each([
    [`${sha1}\tHEAD\n`],
    ["ref: refs/heads/main\tHEAD\n"],
    [`ref: refs/tags/v1\tHEAD\n${sha1}\tHEAD\n`],
  ])("parseRemoteHead without a default branch %j", (output) => {
    expect(() => parseRemoteHead(output, "the-url")).toThrow(
      "Can't find the default branch of the-url.",
    );
  });

  test.each([
    ["", []],
    [`${sha1}\trefs/heads/main\n`, [{ commit: sha1, ref: "refs/heads/main" }]],
    [
      `${sha1}\trefs/heads/a\n${sha1}\trefs/tags/v1\n`,
      [
        { commit: sha1, ref: "refs/heads/a" },
        { commit: sha1, ref: "refs/tags/v1" },
      ],
    ],
    ["warning: something\n", []],
  ])("parseLsRemote %j", (output, expected) => {
    expect(parseLsRemote(output)).toEqual(expected);
  });

  test.each([
    [
      "hint: try again\nfatal: repository 'x' not found\n",
      "repository 'x' not found",
    ],
    ["remote: Not Found\nfatal: unable to access", "Not Found"],
    ["error:   pathspec 'x' did not match", "pathspec 'x' did not match"],
    ["something odd\n  last line  \n", "last line"],
    ["", ""],
  ])("gitReason %j → %j", (stderr, expected) => {
    expect(gitReason(stderr)).toBe(expected);
  });

  test.each([
    ["*** Please tell me who you are.\n\nRun\n", true],
    ["Please Tell Me Who You Are", true],
    ["fatal: not a git repository", false],
  ])("UNKNOWN_IDENTITY %j → %s", (stderr, expected) => {
    expect(UNKNOWN_IDENTITY.test(stderr)).toBe(expected);
  });

  test.each([
    [
      "fatal: not a git repository (or any of the parent directories): .git\n",
      true,
    ],
    ["fatal: Not a git repository: '/tmp/x/.git'", true],
    ["fatal: not a git repository", true],
    ["fatal: detected dubious ownership in repository at '/x'", false],
    ["*** Please tell me who you are.", false],
    ["", false],
  ])("NOT_A_REPOSITORY %j → %s", (stderr, expected) => {
    expect(NOT_A_REPOSITORY.test(stderr)).toBe(expected);
  });

  test.each([
    [
      "Creating pull request\nhttps://github.com/o/r/pull/1\n",
      "https://github.com/o/r/pull/1",
    ],
    [
      "See http://gitlab.local/o/r/-/merge_requests/2 now",
      "http://gitlab.local/o/r/-/merge_requests/2",
    ],
    ["no link here", undefined],
  ])("firstUrl %j", (text, expected) => {
    expect(firstUrl(text)).toBe(expected);
  });
});

describe("repository URLs", () => {
  test.each([
    "https://github.com/o/r.git",
    "git@github.com:o/r.git",
    "https://user@github.com/o/r.git",
    "  /srv/git/r.git  ",
  ])("checkRepositoryUrl accepts %j", (url) => {
    expect(checkRepositoryUrl(url)).toBe(url.trim());
  });

  test.each([
    ["", /isn't a Git repository URL/],
    ["--upload-pack=x", /isn't a Git repository URL/],
    ["ext::sh -c touch% /tmp/x", /isn't a Git repository URL/],
    ["FD::17", /isn't a Git repository URL/],
    ["https://user:token@github.com/o/r.git", /Remove the password/],
    ["ssh://git:pw@host/r.git", /Remove the password/],
  ])("checkRepositoryUrl refuses %j", (url, message) => {
    expect(() => checkRepositoryUrl(url)).toThrow(message);
  });

  test.each([
    ["anthropics/skills", "https://github.com/anthropics/skills.git", null],
    ["a-b/c.d_e", "https://github.com/a-b/c.d_e.git", null],
    [
      "https://github.com/o/r/tree/main/skills/x",
      "https://github.com/o/r.git",
      "main/skills/x",
    ],
    [
      "https://github.com/o/r.git/blob/feature%2Fx/hook.yaml/",
      "https://github.com/o/r.git",
      "feature/x/hook.yaml",
    ],
    [
      "https://gitlab.com/g/r/-/tree/v1/hooks",
      "https://gitlab.com/g/r.git",
      "v1/hooks",
    ],
    ["https://github.com/o/r.git/", "https://github.com/o/r.git", null],
    ["git@github.com:o/r.git", "git@github.com:o/r.git", null],
    ["-owner/repo", "-owner/repo", "throws"],
    ["o/r/extra", "o/r/extra", null],
  ])("parseLocation %j", (input, url, rest) => {
    if (rest === "throws") {
      expect(() => parseLocation(input)).toThrow();

      return;
    }

    expect(parseLocation(input)).toEqual({ url, rest });
  });

  test.each([
    ["~/skills", "/home/me/skills"],
    ["~", "/home/me"],
    ["~user/skills", "~user/skills"],
    ["a/~/b", "a/~/b"],
  ])("expandHome %j", (path, expected) => {
    expect(expandHome(path, testRuntime("/home/me"))).toBe(expected);
  });

  test.each([
    ["/abs", true],
    ["C:\\assets\\skill", true],
    ["C:/assets/skill", true],
    ["\\\\server\\share\\skill", true],
    [".\\skill", true],
    ["~\\skill", true],
    [".", true],
    ["..", true],
    ["./x", true],
    ["../x", true],
    ["~", true],
    ["~/x", true],
    ["  ./x", true],
    ["~user", false],
    ["owner/repo", false],
    ["...", false],
    ["https://github.com/o/r", false],
  ])("looksLocal %j → %s", (source, expected) => {
    expect(looksLocal(source)).toBe(expected);
  });
});

describe("shell words", () => {
  test.each([
    ["claude", true],
    ["v1.2-rc_3", true],
    ["a b", false],
    ["$HOME", false],
    ["/usr/bin/node", false],
    ["it's", false],
    ["", false],
  ])("PLAIN_WORD %j → %s", (word, expected) => {
    expect(PLAIN_WORD.test(word)).toBe(expected);
  });
});

describe("Windows file names", () => {
  test.each([
    ["CON", true],
    ["con.txt", true],
    ["LPT1.log", true],
    ["com9", true],
    ["nul.tar.gz", true],
    ["console", false],
    ["com10", false],
    ["lpt0", false],
    ["acon", false],
    ["", false],
  ])("WINDOWS_DEVICE_NAME %j → %s", (name, expected) => {
    expect(WINDOWS_DEVICE_NAME.test(name)).toBe(expected);
  });
});

describe("harness settings and hook commands", () => {
  test.each([
    [".claude/settings.json", "claude"],
    ["sub/.claude/settings.local.json", "claude"],
    ["plugins/p/hooks/hooks.json", "claude"],
    ["hooks/hooks.json", "claude"],
    [".codex/hooks.json", "codex"],
    [".codex/config.toml", "codex"],
    [".cursor/hooks.json", "cursor"],
    ["hooks/hooks-cursor.json", "cursor"],
    ["my.claude/settings.json", undefined],
    [".claude/settings.jsonc", undefined],
    [".claude/settings.json.bak", undefined],
    ["myhooks/hooks.json", undefined],
    ["config.toml", undefined],
  ])("hookSettingsOwner %j → %s", (path, expected) => {
    expect(hookSettingsOwner(path)).toBe(expected);
  });

  test.each([
    ['"$CLAUDE_PROJECT_DIR/.claude/hooks/check.sh"', ".claude/hooks/check.sh"],
    ["${CLAUDE_PLUGIN_ROOT}/hooks/a.py", "hooks/a.py"],
    ["$(git rev-parse --show-toplevel)/x.sh", "x.sh"],
    ["./run.sh", "run.sh"],
    ["'././run.sh'", "run.sh"],
    ["~/bin/x.sh", "bin/x.sh"],
    ["$lower/x.sh", "$lower/x.sh"],
    ["node", "node"],
    ["", ""],
  ])("scriptPath %j → %j", (token, expected) => {
    expect(scriptPath(token)).toBe(expected);
  });

  test.each([
    ["hooks/check.sh", true],
    ["a.ts", true],
    ["a.mjs", true],
    ["a.py", true],
    ["README.md", false],
    ["sh", false],
    ["a.sh.bak", false],
    ["dir.sh/file", false],
  ])("scriptLike %j → %s", (path, expected) => {
    expect(scriptLike(path)).toBe(expected);
  });

  test.each([
    ["~/.claude/hooks/x.sh", [["~/.claude/hooks/x.sh", ".claude/hooks/x.sh"]]],
    ["$HOME/a.sh --fix", [["$HOME/a.sh", "a.sh"]]],
    ['"${HOME}/b c.sh"', []],
    ['"${HOME}/b.sh"', [["${HOME}/b.sh", "b.sh"]]],
    ["'~/q.py'", [["~/q.py", "q.py"]]],
    [
      "python3 ~/q.py ~/r.py",
      [
        ["~/q.py", "q.py"],
        ["~/r.py", "r.py"],
      ],
    ],
    ["./relative.sh", []],
    ["echo done", []],
    ["~user/x.sh", []],
    ['"', []],
    ["", []],
  ])("commandPaths %j", (command, expected) => {
    expect(commandPaths(command, join(sep, "h"))).toStrictEqual(
      expected.map(([word, path]) => ({
        word,
        path: join(sep, "h", path ?? ""),
      })),
    );
  });

  test("commandPaths keeps absolute paths as written", () => {
    const absolute = join(sep, "opt", "hooks", "x.sh");
    expect(commandPaths(`bash ${absolute}`, join(sep, "h"))).toStrictEqual([
      { word: absolute, path: absolute },
    ]);
  });

  test.each([
    ["check.py", false, "python3 @@check.py"],
    ["a/b.cjs", false, "node @@a/b.cjs"],
    ["b.mjs", false, "node @@b.mjs"],
    ["b.js", false, "node @@b.js"],
    ["c.rb", false, "ruby @@c.rb"],
    ["d.pl", false, "perl @@d.pl"],
    ["a.sh", false, "@@a.sh"],
    ["a.py", true, "@@a.py"],
    ["Makefile", false, "@@Makefile"],
  ])("plainCommand %j executable=%s", (script, executable, expected) => {
    expect(plainCommand(script, executable)).toBe(expected);
  });
});

describe("MCP import", () => {
  test.each([
    ["${API_KEY}", "API_KEY"],
    ["${env:API_KEY}", "API_KEY"],
    ["$API_KEY", "API_KEY"],
    ["$_x1", "_x1"],
    ["Bearer ${X}", undefined],
    ["${X} ", undefined],
    ["$1X", undefined],
    ["${}", undefined],
    ["${env:}", undefined],
    ["plain", undefined],
  ])("variableName %j → %s", (value, expected) => {
    expect(variableName(value)).toBe(expected);
  });

  test.each([
    ["Bearer ${env:TOKEN}", "TOKEN"],
    ["${A}-${B}", "A"],
    ["Bearer $TOKEN", undefined],
  ])("embeddedVariable %j → %s", (value, expected) => {
    expect(embeddedVariable(value)).toBe(expected);
  });

  test.each([
    ["{env:TOKEN}", "${TOKEN}"],
    ["Bearer {env:TOKEN}", "Bearer ${TOKEN}"],
    ["{env:A}-{env:B_2}", "${A}-${B_2}"],
    ["literal", "literal"],
    ["${TOKEN}", "${TOKEN}"],
    ["{env:2BAD}", "{env:2BAD}"],
    ["{ENV:TOKEN}", "{ENV:TOKEN}"],
    ["{env:}", "{env:}"],
  ])("bracedReferences %j → %s", (value, expected) => {
    expect(bracedReferences(value)).toBe(expected);
  });

  const captures = (pattern: RegExp, text: string) =>
    [...text.matchAll(pattern)].map((match) => match.slice(1));

  test.each([
    [`'TOKEN='"$GITHUB_TOKEN"`, [["TOKEN", "GITHUB_TOKEN"]]],
    [
      `'A='"$B" 'B='"$A"`,
      [
        ["A", "B"],
        ["B", "A"],
      ],
    ],
    [`': "\${B:?B is not set}"; exec`, []],
    [`'A='"\${B}"`, []],
    [`'1A='"$B"`, []],
    [`TOKEN="$GITHUB_TOKEN"`, []],
  ])("POSIX_RENAME %j → %j", (text, expected) => {
    expect(captures(POSIX_RENAME, text)).toStrictEqual(expected);
  });

  test.each([
    ["$v0 = $env:GITHUB_TOKEN; $v1 = $env:A", [["GITHUB_TOKEN"], ["A"]]],
    ["if (-not $env:A) { exit 1 }", []],
    ["$v = $env:A", []],
  ])("POWERSHELL_READ %j → %j", (text, expected) => {
    expect(captures(POWERSHELL_READ, text)).toStrictEqual(expected);
  });

  test.each([
    ["[Environment]::SetEnvironmentVariable('TOKEN', $v0)", [["TOKEN"]]],
    [
      "SetEnvironmentVariable('A', $v0); SetEnvironmentVariable('B', $v12)",
      [["A"], ["B"]],
    ],
    ["SetEnvironmentVariable('A', 'x')", []],
    ['SetEnvironmentVariable("A", $v0)', []],
  ])("POWERSHELL_WRITE %j → %j", (text, expected) => {
    expect(captures(POWERSHELL_WRITE, text)).toStrictEqual(expected);
  });

  test.each([
    ["my-server_x-api", "MY_SERVER_X_API"],
    ["a.b c", "A_B_C"],
    ["ALREADY_OK", "ALREADY_OK"],
  ])("envName %j → %s", (text, expected) => {
    expect(envName(text)).toBe(expected);
  });

  test.each([
    ["--api-key=1", true],
    ["--apikey", true],
    ["API_KEY", true],
    ["--token", true],
    ["client_secret", true],
    ["Password", true],
    ["sk-abc123", true],
    ["--verbose", false],
    ["task-sk-1", false],
    ["-y", false],
  ])("looksSecret %j → %s", (arg, expected) => {
    expect(looksSecret(arg)).toBe(expected);
  });
});

describe("package content", () => {
  test.each([
    ["<<<<<<< local\na\n=======\nb\n>>>>>>> remote\n", true],
    ["before\n=======\nafter", true],
    ["||||||| base", true],
    [">>>>>>>", true],
    ["<<<<<<<< eight", false],
    ["  =======", false],
    ["text =======", false],
    ["=======text", false],
    ["# Title\n======\n", false],
  ])("hasConflictMarkers %j → %s", (text, expected) => {
    expect(hasConflictMarkers(text)).toBe(expected);
  });

  test.each([
    ["review-1a2b-2", "review-1a2b"],
    ["review-10", "review"],
    ["review", undefined],
    ["review-", undefined],
  ])("withoutCopyNumber %j → %s", (folder, expected) => {
    expect(withoutCopyNumber(folder)).toBe(expected);
  });

  test.each([
    ["\x1b[31mred", "\\u001b[31mred"],
    ["tab\tand\nnewline", "tab\tand\nnewline"],
    ["bell\x07", "bell\\u0007"],
    ["c1\x9b", "c1\\u009b"],
  ])("safe %j", (value, expected) => {
    expect(safe(value)).toBe(expected);
  });
});

describe("command routing", () => {
  const paths = (command: Command, prefix: string[] = []): string[] =>
    command.commands
      .filter((child) => child.name() !== "help")
      .flatMap((child) => {
        const path = [...prefix, child.name()];

        return [path.join(" "), ...paths(child, path)];
      });

  const commands = paths(createProgram());

  test.each([...cloudOnlyCommands, ...sharedSourceCommands].map((p) => [p]))(
    "%s still matches a real command",
    (pattern) => {
      expect(commands.some((command) => pattern.test(command))).toBe(true);
    },
  );

  test.each([
    ["login", "git", "cloud"],
    ["auth status", "local", "cloud"],
    ["hooks changes", "git", "cloud"],
    ["skills changes list", "local", "cloud"],
    ["hooks promote", "git", "cloud"],
    ["github pulls list", "git", "cloud"],
    ["push", "local", "shared"],
    ["skills pull", "local", "shared"],
    ["mcp versions", "local", "shared"],
    ["knowledge list", "local", "shared"],
    ["knowledge get", "local", "shared"],
    ["knowledge disable", "local", "shared"],
    ["knowledge list", "git", undefined],
    ["knowledgex", "local", undefined],
    ["push", "git", undefined],
    ["sync", "local", undefined],
    ["skills list", "local", undefined],
    ["peoplex", "git", undefined],
    ["login now", "git", undefined],
  ] as const)("commandNeeds(%j, %s) → %s", (command, mode, expected) => {
    expect(commandNeeds(command, mode)).toBe(expected);
  });
});

describe("terminal style codes", () => {
  const bold = (text: string) => `\u001b[1m${text}\u001b[22m`;
  const brand = (text: string) => `\u001b[38;2;197;72;54m${text}\u001b[39m`;

  test.each([
    ["short", 10, "short"],
    ["exactly8", 8, "exactly8"],
    ["long description", 8, "long de…"],
    ["long", 1, "…"],
    ["long", 0, "…"],
    [bold("long description"), 8, bold("long de…")],
    [
      `${bold("abcdefg")}${brand("hijkl")}`,
      8,
      `${bold("abcdefg")}${brand("…")}`,
    ],
    [`${bold("ab")}cdefghij`, 5, `${bold("ab")}cd…`],
    ["\u001b[mplain text here", 5, "\u001b[mplai…"],
  ])("truncate %j to %i → %j", (text, width, expected) => {
    expect(truncate(text, width)).toBe(expected);
  });
});

describe("wrapped lines", () => {
  test.each([
    ["Plain words here", { start: 0, indent: 0, outer: 0 }],
    ["✖ It failed", { start: 2, indent: 2, outer: 2 }],
    ["  ! It failed", { start: 4, indent: 4, outer: 4 }],
    ["  Fix: barndog sync", { start: 7, indent: 7, outer: 2 }],
    ["    Command: rm -rf x", { start: 13, indent: 13, outer: 4 }],
    ["Next: barndog sync  to apply  them", { start: 6, indent: 6, outer: 0 }],
    ["Prefix: value", { start: 0, indent: 0, outer: 0 }],
    ["✔ Session  Signed in", { start: 11, indent: 11, outer: 2 }],
    ["✔ All up to date.  Tip: sync", { start: 2, indent: 2, outer: 2 }],
    [`${"x".repeat(50)}  detail`, { start: 52, indent: 0, outer: 0 }],
    ["! ~/a.md: unreadable", { start: 2, indent: 2, outer: 2 }],
    ["  review  org  Reads a diff", null],
    ["a\tb", null],
    ["  ~/Application Support/x", null],
    ["Folder  /srv/a b", null],
    [String.raw`  C:\Program Files\x`, null],
  ])("lineLayout %j → %j", (line, expected) => {
    expect(lineLayout(line, 60)).toEqual(expected);
  });

  test.each([
    ["barndog sync", ""],
    ["barndog sync, then restart", " then restart"],
    ["barndog push.", ""],
    ["barndog sync once the workspace is up", " workspace is up"],
    [
      "barndog skills add <url> --only <name or folder> to pick one",
      " pick one",
    ],
    ["barndog mcp env set github API_KEY to keep it", " to keep it"],
    ["barndog skills rename a --as 'my b' and go", " and go"],
    ["barndog sync  to apply", "  to apply"],
  ])("commandEnd %j leaves %j", (line, rest) => {
    expect(line.slice(commandEnd(line, 0))).toBe(rest);
  });
});

describe("result labels and one-line text", () => {
  test.each([
    ["packageId", "Package id"],
    ["harness_name", "Harness name"],
    ["status", "Status"],
    ["assetIDs", "Asset ids"],
    ["API_KEY", "API_KEY"],
    ["X", "X"],
    ["", ""],
  ])("fieldLabel %j → %j", (key, expected) => {
    expect(fieldLabel(key)).toBe(expected);
  });

  test.each([
    ["Reviews diffs", "Reviews diffs"],
    ["Reviews\ndiffs", "Reviews diffs"],
    ["Reviews\r\ndiffs\n\nfast", "Reviews diffs fast"],
    ["trailing\n", "trailing "],
    ["", ""],
  ])("oneLine %j → %j", (text, expected) => {
    expect(oneLine(text)).toBe(expected);
  });

  test.each([
    ["code review", ["code", "review"]],
    ["  code\treview\n ", ["code", "review"]],
    ["one", ["one"]],
    ["   ", []],
    ["", []],
  ])("words %j → %j", (text, expected) => {
    expect(words(text)).toEqual(expected);
  });
});
