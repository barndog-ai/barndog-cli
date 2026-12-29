/**
 * Breaks long lines between words at the terminal's width, so the terminal
 * doesn't cut them mid-word. Commands stay on one line, because people copy
 * them: a hard line break inside one would run half of it.
 */
import { STYLE_CODE, visibleWidth } from "./format.js";

/** Below this many columns of text, a hanging indent costs more than it helps. */
const MIN_TEXT_COLUMNS = 24;

/** Words after `barndog` in a sentence that may name the command, as in `barndog mcp env set`. */
const MAX_COMMAND_WORDS = 3;

/** Asset names that may stand between those words and an argument, as in `… set github API_KEY`. */
const MAX_NAME_WORDS = 1;

const BOLD_ON = "\u001b[1m";

/** Ends both bold and dim. */
const BOLD_OFF = "\u001b[22m";

/** Part of a line: `start` included, `end` not. */
type Range = { start: number; end: number };

type Break = Range & { indent: number };

type Layout = { start: number; indent: number; outer: number };

/** Spaces, then a mark such as `✖ `, then a label that introduces a command: `  Fix: `. */
const LEAD = /^( *(?:[!✔✖+~-] )?)((?:Fix|Next|Tip|Command): )?/;

/** Two or more spaces between words, which align columns: `Folder  ~/work`. */
const COLUMN_GAP = /(?<=\S) {2,}(?=\S)/g;

/** A line that is only a path, which can contain spaces: `  ~/a b`, `Folder  /srv/a b`, `C:\a b`. */
const PATH_START = /^(?:~?[/\\]|[A-Z]:\\)/;

/**
 * Where a line's text starts, after its mark and label, and the indents its
 * continuation lines can have: under the text, or under the label when a
 * command needs the room. Null for aligned columns, which wrapping would
 * damage, and for a path on its own.
 *
 * @internal Exported for its table test in `src/tests/patterns.test.ts`.
 */
export function lineLayout(line: string, columns: number): Layout | null {
  const [lead = "", mark = "", label] = LEAD.exec(line) ?? [];
  const gaps = [...line.slice(lead.length).matchAll(COLUMN_GAP)];
  if (line.includes("\t") || (!label && gaps.length > 1)) {
    return null;
  }

  const [gap] = gaps;
  let start = lead.length;
  // After a sentence the gap only sets off a remark: `3 assets up to date.  Tip: …`.
  if (!label && gap && line[lead.length + gap.index - 1] !== ".") {
    start += gap.index + gap[0].length;
  }

  if (!mark.trim() && PATH_START.test(line.slice(start))) {
    return null;
  }

  const indent = [start, mark.length].find(
    (width) => columns - width >= MIN_TEXT_COLUMNS,
  );

  return { start, indent: indent ?? 0, outer: mark.length };
}

/** The programs BarnDog's instructions tell people to run. */
const PROGRAM = /^(?:barndog|chmod|git|npm|rm|unset|Remove-Item) /;

/** What ends a command that is part of a sentence: `barndog sync, then …`, or a remark after a gap. */
const COMMAND_END = /[,.] | {2}/;

/** `text` up to where the command it starts with ends; quoted arguments can contain anything. */
function commandLength(text: string) {
  const unquoted = text.replace(/'[^']*'/g, (quoted) =>
    "'".repeat(quoted.length),
  );

  const end = unquoted.search(COMMAND_END);

  return end < 0 ? text.length : end;
}

/** One word of a command: `sync`, `<name or folder>`, `'my file'`. */
const COMMAND_WORD = / (<[^>]*>\S*|'[^']*'\S*|\S+)/y;

/** A word only a command has: `--as`, `<name>`, `team/web`, `'a b'`, `API_KEY`. */
const ARGUMENT = /^[-<']|[/=]|^[A-Z\d]+_[A-Z\d_]+/;

/** The punctuation after a command's last word: `run barndog sync.` */
const SENTENCE_END = /[,.;:!?)]$/;

/**
 * Where the command at `start` ends in a sentence that doesn't mark it:
 * `run barndog skills add <url> --as x again`. It may take in a word or two
 * more, which only moves them to the next line with the command.
 *
 * @internal Exported for its table test in `src/tests/patterns.test.ts`.
 */
export function commandEnd(line: string, start: number): number {
  const word = new RegExp(COMMAND_WORD);
  word.lastIndex = start + "barndog".length;
  let end = word.lastIndex;
  let plainWords = 0;
  let afterFlag = false;
  for (let match = word.exec(line); match; match = word.exec(line)) {
    const [, text = ""] = match;
    const argument = afterFlag || ARGUMENT.test(text);
    plainWords += argument ? 0 : 1;
    if (plainWords > MAX_COMMAND_WORDS + MAX_NAME_WORDS) {
      break;
    }

    // Past the command's own words, a plain word counts only when an argument follows it.
    if (argument || plainWords <= MAX_COMMAND_WORDS) {
      end = word.lastIndex;
    }

    if (SENTENCE_END.test(text)) {
      break;
    }

    afterFlag = text.startsWith("-");
  }

  return end;
}

/** The parts of a styled line in bold, as positions in its plain text. */
function boldRanges(styled: string): Range[] {
  const ranges: Range[] = [];
  let position = 0;
  let start: number | undefined;
  for (const part of styled.split(STYLE_CODE)) {
    if (part === BOLD_ON) {
      start = position;
    } else if (part === BOLD_OFF && start !== undefined) {
      ranges.push({ start, end: position });
      start = undefined;
    } else if (!STYLE_CODE.test(part)) {
      position += part.length;
    }
  }

  return ranges;
}

/** A command introduced by a colon, such as `Fix: barndog sync`, or on a line of its own. */
const INTRODUCED_COMMAND = /(?<=: +|^ *)(?:barndog|git|npm) /g;

/** `barndog` followed by a word is always the command; the product is BarnDog. */
const INLINE_COMMAND = /(?<![^\s(])barndog (?=\S)/g;

/**
 * The commands in a line. Bold marks one exactly; a line without color, or a
 * sentence that names a command in plain text, is read by its words.
 */
function commandRanges(plain: string, styled: string): Range[] {
  const label = /^ *Command: /.exec(plain);
  if (label) {
    return [{ start: label[0].length, end: plain.length }];
  }

  const bold = boldRanges(styled).flatMap(({ start, end }) => {
    const text = plain.slice(start, end);

    return PROGRAM.test(text)
      ? [{ start, end: start + commandLength(text) }]
      : [];
  });

  const introduced = [...plain.matchAll(INTRODUCED_COMMAND)].map(
    ({ index }) => ({
      start: index,
      end: index + commandLength(plain.slice(index)),
    }),
  );

  const inline = [...plain.matchAll(INLINE_COMMAND)].map(({ index }) => ({
    start: index,
    end: commandEnd(plain, index),
  }));

  const isExact = ({ start }: Range) =>
    bold.some((range) => range.start === start);

  return [
    ...bold,
    ...[...introduced, ...inline].filter((range) => !isExact(range)),
  ];
}

/** Where to break a line so that no part between two breaks is wider than `room`, if it can be. */
function lineBreaks(
  plain: string,
  layout: Layout,
  commands: readonly Range[],
  room: number,
): Break[] {
  const { start, indent, outer } = layout;
  const spaces = [...plain.slice(start).matchAll(/ +(?=\S)/g)]
    .map((match) => ({
      start: start + match.index,
      end: start + match.index + match[0].length,
    }))
    .filter(
      (space) =>
        !commands.some(
          (command) => command.start < space.start && space.end < command.end,
        ),
    );

  const breaks: Break[] = [];
  let column = visibleWidth(plain.slice(0, start));
  const place = (before: Range, end: number) => {
    const width = visibleWidth(plain.slice(before.end, end));
    const gap = before.end - before.start;
    if (column + gap + width <= room) {
      column += gap + width;

      return;
    }

    // Too wide for the indent: further left it may still fit whole.
    const left = [indent, outer].find((i) => i + width <= room) ?? 0;
    breaks.push({ ...before, indent: left });
    column = left + width;
  };

  const firstEnd = spaces[0]?.start ?? plain.length;
  const label = plain.slice(0, start).trimEnd();
  if (/\w/.test(label) && commands.some((c) => c.start === start)) {
    // A command may leave its label for a line of its own; other text stays beside it.
    column = visibleWidth(label);
    place({ start: label.length, end: start }, firstEnd);
  } else {
    column += visibleWidth(plain.slice(start, firstEnd));
  }

  spaces.forEach((space, index) =>
    place(space, spaces[index + 1]?.start ?? plain.length),
  );

  return breaks;
}

/** Replaces the spaces at each break with a new line, leaving every style code in place. */
function applyBreaks(styled: string, breaks: readonly Break[]): string {
  let position = 0;

  return styled
    .split(STYLE_CODE)
    .map((part) => {
      if (STYLE_CODE.test(part)) {
        return part;
      }

      const from = position;
      position += part.length;

      return part
        .split("")
        .map((character, index) => {
          const at = from + index;
          const found = breaks.find((b) => b.start <= at && at < b.end);
          if (!found) {
            return character;
          }

          return found.start === at ? `\n${" ".repeat(found.indent)}` : "";
        })
        .join("");
    })
    .join("");
}

function wrapLine(styled: string, columns: number): string {
  if (visibleWidth(styled) <= columns) {
    return styled;
  }

  const plain = styled
    .split(STYLE_CODE)
    .filter((part) => !STYLE_CODE.test(part))
    .join("");

  const layout = lineLayout(plain, columns);
  if (!layout) {
    return styled;
  }

  // A spare column keeps the terminal from wrapping a full line itself.
  const breaks = lineBreaks(
    plain,
    layout,
    commandRanges(plain, styled),
    columns - 1,
  );

  return applyBreaks(styled, breaks);
}

/**
 * `text` with each line wider than `columns` broken between words, its
 * continuation lines indented under its text. A word or command wider than
 * the terminal stays whole, for the terminal to wrap.
 */
export function wrapText(text: string, columns: number): string {
  return text
    .split("\n")
    .map((line) => wrapLine(line, columns))
    .join("\n");
}
