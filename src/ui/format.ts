import { NOT_SHARED } from "../features/server/origin.js";
import { stripVTControlCharacters, styleText } from "node:util";
import { danger, primary, selected } from "./theme.js";
import { CONSTANT_CASE, words } from "../shared/patterns.js";
import { isRecord } from "../shared/values.js";
import { HEX_RADIX } from "../shared/constants.js";

/** Keep the flexible table column readable when shrinking to terminal width. */
const MIN_FLEX_COLUMN_WIDTH = 8;

/** JavaScript Unicode escapes encode a UTF-16 code unit with four hex digits. */
const UNICODE_ESCAPE_DIGITS = 4;

/** C0 and C1 control characters other than tab and line feed, such as ESC (`\x1b`). */
// eslint-disable-next-line no-control-regex -- finding control characters is the point
const CONTROL_CHARACTERS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/**
 * Remote package text must not be able to emit terminal control sequences:
 * `"\x1b[31mred"` → `"\\u001b[31mred"`.
 */
export function safe(value: unknown) {
  return String(value).replace(
    CONTROL_CHARACTERS,
    (c) =>
      `\\u${c.charCodeAt(0).toString(HEX_RADIX).padStart(UNICODE_ESCAPE_DIGITS, "0")}`,
  );
}

type Style = Parameters<typeof styleText>[0];

const paint = (style: Style, text: string) =>
  styleText(style, text, { stream: process.stdout });

/**
 * Emphasis for commands, names and values, using Node's stream-aware color
 * policy for stdout.
 */
export const bold = (text: string) => paint("bold", text);

export const dim = (text: string) => paint("dim", text);

export const warn = (text: string) => paint("yellow", text);

export const ok = (text: string) => selected(text);

export const bad = (text: string) => danger(text);

/** Dimmed danger, for things the user has turned off. */
export const off = (text: string) => dim(danger(text));

/** Removes terminal control sequences and folds whitespace in remote text. */
export function clean(value: unknown): string {
  return words(safe(value)).join(" ");
}

/**
 * Counts Unicode code points after stripping terminal control sequences. This
 * is a layout approximation, not the display-cell width of wide characters or
 * emoji.
 */
export function visibleWidth(text: string): number {
  return [...stripVTControlCharacters(text)].length;
}

/**
 * `text` with each part between backticks in bold instead, as code words are
 * shown in the terminal: "`--origin` is now `--owner`".
 */
export const codeWords = (text: string) =>
  text
    .split("`")
    .map((part, index) => (index % 2 ? bold(part) : part))
    .join("");

/** `text` followed by spaces to `width` visible columns. */
export function pad(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

/** One SGR style code, such as `\u001b[1m` (bold) or `\u001b[38;2;197;72;54m`; captured so `split` keeps it. */
// eslint-disable-next-line no-control-regex -- matches terminal style codes
export const STYLE_CODE = /(\u001b\[[\d;]*m)/;

/** `text` cut to `width` visible columns with `…`, keeping its style codes. */
export function truncate(text: string, width: number): string {
  const plain = stripVTControlCharacters(text);
  if ([...plain].length <= width) {
    return text;
  }

  if (width <= 1) {
    return "…";
  }

  // Every style code is kept, so a cut cell looks like the uncut ones.
  let room = width - 1;
  let cut = false;
  let output = "";
  for (const part of text.split(STYLE_CODE)) {
    if (part.startsWith("\u001b[")) {
      output += part;
      continue;
    }

    if (cut) {
      continue;
    }

    const characters = [...part];
    if (characters.length <= room) {
      output += part;
      room -= characters.length;
      continue;
    }

    output += `${characters.slice(0, room).join("")}…`;
    cut = true;
  }

  return output;
}

/**
 * A command's title line: the brand name in the primary color, then `title` in
 * bold.
 */
export function heading(title: string): string {
  return `${primary(bold("BarnDog"))} ${bold(title)}`;
}

export function section(title: string): string {
  return bold(title);
}

/** A `Next:`, `Fix:` or `Tip:` line suggesting a command to run. */
export function hint(command: string, label: "Next" | "Fix" | "Tip" = "Next") {
  return `${dim(`${label}:`)} ${bold(command)}`;
}

/** Aligned key/value rows; empty values are omitted. */
export function fields(
  rows: readonly (readonly [string, string | undefined | null])[],
  indent = 0,
): string[] {
  const visible = rows.filter(
    (row): row is readonly [string, string] => !!row[1],
  );

  const width = Math.max(0, ...visible.map(([label]) => label.length));

  return visible.map(
    ([label, value]) =>
      `${" ".repeat(indent)}${dim(pad(label, width))}  ${value}`,
  );
}

/**
 * Lines a choice's description always takes, so a checklist keeps its height
 * as the cursor moves between short and long descriptions.
 */
const DESCRIPTION_LINES = 5;

/** Columns assumed when the output has no terminal dimensions. */
const FALLBACK_COLUMNS = 80;

/** Inquirer's checklist lines besides choices and description: question, blank line, key help. */
const CHECKLIST_FIXED_LINES = 3;

/** Lines a checklist takes besides its choices, with one spare. */
const CHECKLIST_CHROME_LINES = CHECKLIST_FIXED_LINES + DESCRIPTION_LINES + 1;

/** Inquirer's own page size, the fewest choices a checklist shows. */
const MIN_CHECKLIST_PAGE = 7;

/** How many of `count` choices a checklist shows at once: as many as the terminal's height fits. */
export function checklistPageSize(count: number) {
  const rows = process.stdout.rows || 0;

  return Math.max(
    MIN_CHECKLIST_PAGE,
    Math.min(count, rows - CHECKLIST_CHROME_LINES),
  );
}

/** Words wrapped to lines of at most `width` columns; a longer word is cut. */
function wrapWords(text: string, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ").filter(Boolean)) {
      if (!line) {
        line = word;
      } else if (visibleWidth(line) + 1 + visibleWidth(word) <= width) {
        line += ` ${word}`;
      } else {
        lines.push(line);
        line = word;
      }
    }

    lines.push(line);
  }

  return lines.map((line) => truncate(line, width));
}

/**
 * A bold label before each comma-separated list, the lists aligned and
 * wrapped under themselves rather than under the label:
 *
 *   node_repl  NODE_REPL_INSTRUCTIONS_USE_CASE_CHROME,
 *              BROWSER_USE_ACCESS_PIPE_PATH
 */
export function labelledLists(
  rows: readonly { label: string; items: readonly string[] }[],
  options: { indent: number; width?: number },
): string[] {
  const width = options.width ?? (process.stdout.columns || FALLBACK_COLUMNS);
  const labelWidth = Math.max(0, ...rows.map((row) => visibleWidth(row.label)));
  const lead = options.indent + labelWidth + 2;
  // A spare column keeps the terminal from wrapping a full line itself.
  const room = Math.max(MIN_FLEX_COLUMN_WIDTH, width - lead - 1);

  return rows.flatMap((row) =>
    wrapWords(row.items.map(clean).join(", "), room).map(
      (line, index) =>
        `${" ".repeat(options.indent)}${index ? " ".repeat(labelWidth) : bold(pad(clean(row.label), labelWidth))}  ${line}`,
    ),
  );
}

/**
 * A choice's description as exactly five lines: wrapped to the terminal,
 * padded when shorter and cut with `…` when longer.
 */
export function choiceDescription(
  text: string,
  width = process.stdout.columns || FALLBACK_COLUMNS,
) {
  // A spare column keeps the terminal from wrapping a full line itself.
  const room = width - 1;
  const lines = wrapWords(text.trim(), room);
  const shown =
    lines.length > DESCRIPTION_LINES
      ? [
          ...lines.slice(0, DESCRIPTION_LINES - 1),
          truncate(
            `${lines[DESCRIPTION_LINES - 1]} ${lines[DESCRIPTION_LINES]}`,
            room,
          ),
        ]
      : lines;

  return [
    ...shown,
    ...Array<string>(DESCRIPTION_LINES - shown.length).fill(""),
  ].join("\n");
}

/** Layout for `table()`. `width` defaults to the terminal's width. */
export type TableOptions = {
  header?: readonly string[];
  indent?: number;
  /** The column that shrinks when the terminal is narrow; defaults to the last. */
  flex?: number;
  width?: number;
};

/** Aligned columns with ANSI-aware widths that fit the terminal. */
export function table(
  rows: readonly (readonly string[])[],
  options: TableOptions = {},
): string[] {
  const indent = " ".repeat(options.indent ?? 2);
  const all = options.header
    ? [options.header.map((cell) => dim(cell)), ...rows]
    : [...rows];

  if (!all.length) {
    return [];
  }

  const count = Math.max(...all.map((row) => row.length));
  const widths = Array.from({ length: count }, (_, column) =>
    Math.max(0, ...all.map((row) => visibleWidth(row[column] ?? ""))),
  );

  const flex = options.flex ?? count - 1;
  const available =
    (options.width ?? (process.stdout.columns || Infinity)) -
    indent.length -
    (count - 1) * 2;

  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total > available && widths[flex] !== undefined) {
    widths[flex] = Math.max(
      MIN_FLEX_COLUMN_WIDTH,
      widths[flex] - (total - available),
    );
  }

  return all.map((row) =>
    (
      indent +
      widths
        .map((width, column) => {
          const cell = row[column] ?? "";
          const fitted =
            visibleWidth(cell) > width ? truncate(cell, width) : cell;

          return column === count - 1 ? fitted : pad(fitted, width);
        })
        .join("  ")
    ).trimEnd(),
  );
}

/** Known states get a color; any other text shows as it is. */
export function badge(state: string, label: string = state): string {
  switch (state) {
    case "installed":
    case "enabled":
      return ok(label);
    case "unsupported":
    case "clash":
    case "pending":
    case "skipped":
      return warn(label);
    case "missing":
    case "unavailable":
      return bad(label);
    case "disabled":
      return off(label);
    default:
      return dim(label);
  }
}

export { originLabel } from "../features/server/origin.js";

/** The asset itself, where its scope label would be {@link NOT_SHARED}. */
export const ONE_NOT_SHARED = "the one no longer shared";

/** A scope label where it stands for the asset itself: `org`, `the one no longer shared`. */
export const inSentence = (origin: string) =>
  origin === NOT_SHARED ? ONE_NOT_SHARED : origin;

/** `1 skill`, `2 skills`; pass `many` for irregular plurals. */
export function plural(count: number, noun: string, many = `${noun}s`) {
  return `${count} ${count === 1 ? noun : many}`;
}

/** `up_to_date` → `Up to date`: a server or state code as a label. */
export function humanize(value: string): string {
  const text = value.replaceAll("_", " ");

  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The `--json` rendering of a result: two-space indented JSON, without a
 * trailing newline.
 */
export function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export const ORIGIN_HELP =
  "Owning scope, such as org, team/engineering, repo/web-app or dev/john";

const isPlain = (value: unknown) =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

const show = (value: unknown) =>
  value === null || value === undefined ? dim("—") : clean(value);

/** A lowercase letter followed by a capital: the word break inside `packageId`. */
const CAMEL_CASE_BREAK = /([a-z])([A-Z])/g;

/**
 * The label for a result field: `packageId` → `Package id`, `harness_name` →
 * `Harness name`. Environment variable names such as `API_KEY` are data, not
 * field labels, so they stay as they are.
 *
 * @internal Exported for its table test in `src/tests/patterns.test.ts`.
 */
export const fieldLabel = (key: string) =>
  CONSTANT_CASE.test(key)
    ? key
    : humanize(key.replace(CAMEL_CASE_BREAK, "$1 $2").toLowerCase());

/** Readable fallback for structured results: key/value blocks and tables. */
export function renderValue(value: unknown, indent = 0): string[] {
  if (isPlain(value)) {
    return [`${" ".repeat(indent)}${show(value)}`];
  }

  if (Array.isArray(value)) {
    if (!value.length) {
      return [`${" ".repeat(indent)}${dim("None.")}`];
    }

    const rows = value.filter(isRecord);
    const [first] = rows;
    if (first && rows.length === value.length) {
      const keys = Object.keys(first).filter((key) =>
        rows.every((row) => isPlain(row[key])),
      );

      if (keys.length) {
        return table(
          rows.map((row) => keys.map((key) => show(row[key]))),
          { header: keys.map(fieldLabel), indent: indent + 2 },
        );
      }
    }

    return value.flatMap((row, index) => [
      ...(index ? [""] : []),
      ...renderValue(row, indent),
    ]);
  }

  const entries = Object.entries(isRecord(value) ? value : {});
  const simple = entries.filter(([, v]) => isPlain(v));
  const nested = entries.filter(([, v]) => !isPlain(v) && v !== undefined);

  return [
    ...fields(
      simple.map(([key, v]) => [fieldLabel(key), show(v)] as const),
      indent,
    ),
    ...nested.flatMap(([key, v]) => [
      `${" ".repeat(indent)}${bold(fieldLabel(key))}`,
      ...renderValue(v, indent + 2),
    ]),
  ];
}
