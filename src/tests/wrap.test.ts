import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createProgram } from "../program.js";
import type { Check } from "../features/doctor/check.js";
import { table, visibleWidth } from "../ui/format.js";
import { print, printError } from "../ui/print.js";
import { wrapText } from "../ui/wrap.js";

// Written out, because tests run with color off.
const bold = (text: string) => `\u001b[1m${text}\u001b[22m`;
const dim = (text: string) => `\u001b[2m${text}\u001b[22m`;

const LONG_NOTICE =
  "! A set you subscribe to isn't available to you any more. What it installed stays, without updates: crash-triage, store-checklist.";

describe("wrapping a message", () => {
  test("breaks between words, under the text after the mark", () => {
    expect(wrapText(LONG_NOTICE, 96).split("\n")).toEqual([
      "! A set you subscribe to isn't available to you any more. What it installed stays, without",
      "  updates: crash-triage, store-checklist.",
    ]);
  });

  test.each([60, 40, 30])("fits every line in %i columns", (columns) => {
    const lines = wrapText(LONG_NOTICE, columns).split("\n");

    expect(Math.max(...lines.map(visibleWidth))).toBeLessThan(columns);
    expect(lines.map((line) => line.trim()).join(" ")).toBe(LONG_NOTICE);
  });

  test("leaves lines that fit, and blank lines, alone", () => {
    const text = `\n${"x ".repeat(39)}xx\n\n  short`;

    expect(wrapText(text, 80)).toBe(text);
  });

  test("continues a doctor row under its detail, and under the mark when there's no room", () => {
    const row = "! Git access  The repo was last read three days ago";

    expect(wrapText(row, 44).split("\n")).toEqual([
      "! Git access  The repo was last read three",
      "              days ago",
    ]);

    expect(wrapText(row, 30).split("\n")).toEqual([
      "! Git access  The repo was",
      "  last read three days ago",
    ]);
  });

  test("continues instructions in words under the words, not the label", () => {
    expect(
      wrapText("  Fix: Move that file aside, then run it again", 32).split(
        "\n",
      ),
    ).toEqual(["  Fix: Move that file aside,", "       then run it again"]);
  });

  test("keeps every style code and measures without them", () => {
    const styled = `${dim(`Nothing was adopted for ${bold("release-notes")} because`)} it changed`;
    const wrapped = wrapText(styled, 40);

    expect(wrapped).toBe(
      `${dim(`Nothing was adopted for ${bold("release-notes")}\nbecause`)} it changed`,
    );

    expect(stripVTControlCharacters(wrapped)).toBe(
      wrapText(stripVTControlCharacters(styled), 40),
    );
  });

  test("counts characters outside the basic plane as the other layouts do", () => {
    expect(wrapText("𝒂𝒃 𝒄𝒅 𝒆𝒇", 6)).toBe("𝒂𝒃 𝒄𝒅\n𝒆𝒇");
  });
});

describe("what stays whole", () => {
  test("a word wider than the terminal starts its own line, unchanged", () => {
    const url = `https://example.com/${"a".repeat(40)}`;

    expect(wrapText(`! Open ${url} to continue`, 40).split("\n")).toEqual([
      "! Open",
      url,
      "  to continue",
    ]);
  });

  test("a line that is only a path, spaces included", () => {
    const path = "~/Library/Application Support/Cursor/User/settings.json";

    for (const line of [`    ${path}`, `Folder  ${path}`]) {
      expect(wrapText(line, 40)).toBe(line);
    }
  });

  test.each([
    [
      "moves to the next line when it fits there",
      `  ${dim("To bring it back:")} ${bold("barndog skills enable review")}`,
      "  To bring it back:\n  barndog skills enable review",
    ],
    [
      "moves under its label when it doesn't fit under its text",
      `  ${dim("Fix:")} ${bold("barndog skills rename review --as my")}`,
      "  Fix:\n  barndog skills rename review --as my",
    ],
    [
      "starts at the edge when it needs the room",
      `  ${dim("Fix:")} ${bold("barndog skills rename review --as mine2")}`,
      "  Fix:\nbarndog skills rename review --as mine2",
    ],
    [
      "is left to the terminal when it is wider",
      `  ${dim("Command:")} ${bold("rm -rf '/home/a b/c' && barndog sync --verbose")}`,
      "  Command:\nrm -rf '/home/a b/c' && barndog sync --verbose",
    ],
    [
      "stays whole without color",
      "  Fix: barndog skills rename review --as mine2",
      "  Fix:\nbarndog skills rename review --as mine2",
    ],
    [
      "keeps quoted arguments, whatever they contain",
      "  Fix: barndog hooks add '~/a, b' --copy, then sync",
      "  Fix:\n  barndog hooks add '~/a, b' --copy,\n       then sync",
    ],
    [
      "stays whole in a sentence",
      "✖ This folder is read by barndog mcp env set github API_KEY.",
      "✖ This folder is read by\n  barndog mcp env set github API_KEY.",
    ],
    [
      "keeps no more of a sentence than bold marks",
      `The next ${bold("barndog sync")} writes it into every coding tool`,
      "The next barndog sync writes it into\nevery coding tool",
    ],
    [
      "leaves room for the remark after it",
      `  ${dim("Tip:")} ${bold("barndog doctor")}${dim("  to see which one and why")}`,
      "  Tip: barndog doctor  to see which one\n       and why",
    ],
  ])("a command %s", (_, line, expected) => {
    expect(stripVTControlCharacters(wrapText(line, 40))).toBe(expected);
  });

  test("an indented command on a line of its own", () => {
    const line = `    ${bold("barndog mcp auth github --origin local --harness claude")}`;

    expect(wrapText(line, 40)).toBe(line);
  });

  test("a table row too wide for the terminal", () => {
    const rows = table(
      [
        [bold("release-notes"), "team/engineering", "Writes the notes"],
        ["review", "org", "Reads a diff"],
      ],
      { header: ["Name", "Origin", "Description"], width: 40 },
    );

    expect(Math.max(...rows.map(visibleWidth))).toBeGreaterThan(40);
    expect(wrapText(rows.join("\n"), 40)).toBe(rows.join("\n"));
  });
});

/** Runs `body` with stdout and stderr set to a terminal of `columns`, or to a pipe. */
async function withOutput(
  output: { isTTY: boolean; columns?: number },
  body: () => unknown,
) {
  const streams = [process.stdout, process.stderr];
  const keys = ["isTTY", "columns"] as const;
  const saved = streams.flatMap((stream) =>
    keys.map((key) => ({
      stream,
      key,
      descriptor: Object.getOwnPropertyDescriptor(stream, key),
    })),
  );

  for (const { stream, key } of saved) {
    Object.defineProperty(stream, key, {
      value: output[key],
      configurable: true,
    });
  }

  try {
    await body();
  } finally {
    for (const { stream, key, descriptor } of saved) {
      if (descriptor) {
        Object.defineProperty(stream, key, descriptor);
      } else {
        Reflect.deleteProperty(stream, key);
      }
    }
  }
}

describe("what reaches the terminal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const spies = () => ({
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
  });

  const terminal = { isTTY: true, columns: 40 };

  test("messages and errors fit the terminal; exact text doesn't change", async () => {
    const { log, error } = spies();
    await withOutput(terminal, () => {
      print(LONG_NOTICE);
      print(LONG_NOTICE, { exact: true });
      printError(LONG_NOTICE);
    });

    const wrapped = wrapText(LONG_NOTICE, 40);

    expect(log.mock.calls).toEqual([[wrapped], [LONG_NOTICE]]);
    expect(error.mock.calls).toEqual([[wrapped]]);
  });

  test.each([
    ["a pipe", { isTTY: false, columns: 40 }],
    ["a terminal of unknown width", { isTTY: true, columns: 0 }],
  ])("%s gets the text unchanged", async (_, output) => {
    const { log, error } = spies();
    await withOutput(output, () => {
      print(LONG_NOTICE);
      printError(LONG_NOTICE);
    });

    expect(log.mock.calls).toEqual([[LONG_NOTICE]]);
    expect(error.mock.calls).toEqual([[LONG_NOTICE]]);
  });

  const check: Check = {
    name: "Session",
    status: "warn",
    detail: "The server didn't answer, so this is what it last said",
    fix: "barndog login",
  };

  const doctor = (...flags: string[]) =>
    createProgram({
      doctor: async () => ({ checks: [check], hooksMissingTools: 0 }),
    }).parseAsync(["doctor", ...flags], { from: "user" });

  test("a command wraps its text", async () => {
    const { log } = spies();
    await withOutput(terminal, () => doctor());

    expect(log.mock.calls.flat().join("\n")).toContain(
      "! Session  The server didn't answer, so\n           this is what it last said\n           Fix: barndog login",
    );
  });

  test("--json is never wrapped", async () => {
    const { log } = spies();
    await withOutput(terminal, () => doctor("--json"));

    expect(log.mock.calls).toEqual([[JSON.stringify([check], null, 2)]]);
  });

  const patch = `+${"a line of a file that is long ".repeat(4)}`;

  test("diffs are never wrapped", async () => {
    const { log } = spies();
    await withOutput(terminal, () =>
      createProgram({
        workingDiff: async () => [
          {
            path: "SKILL.md",
            kind: "modified",
            patch,
            binary: false,
            oldExecutable: false,
            newExecutable: false,
          },
        ],
      }).parseAsync(["diff"], { from: "user" }),
    );

    expect(log.mock.calls.flat()).toContain(patch);
  });
});
