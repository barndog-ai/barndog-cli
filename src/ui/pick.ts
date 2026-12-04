import { words } from "../shared/patterns.js";
import {
  createPrompt,
  isDownKey,
  isEnterKey,
  isSpaceKey,
  isTabKey,
  isUpKey,
  makeTheme,
  useKeypress,
  useMemo,
  usePagination,
  usePrefix,
  useState,
} from "@inquirer/core";
import { cursorHide } from "@inquirer/ansi";
import { stripVTControlCharacters, styleText } from "node:util";
import { NothingToDoError } from "../errors.js";
import { promptTheme, selected } from "./theme.js";
import { defined } from "../shared/lookup.js";
import { pad, truncate, visibleWidth } from "./format.js";

/** Cap names to leave room for hints in the picker. */
const MAX_CHOICE_NAME_WIDTH = 40;

/** Show ten choices before scrolling by default. */
const DEFAULT_PICKER_PAGE_SIZE = 10;

/** Assume one hundred columns when the output has no terminal dimensions. */
const FALLBACK_TERMINAL_COLUMNS = 100;

/** Reserve four columns for picker indentation and cursor spacing. */
const PICKER_ROW_CHROME_WIDTH = 4;

/** Only show a hint when at least four columns remain. */
const MIN_HINT_ROOM = 3;

export type PickChoice<T> = {
  value: T;
  name: string;
  /**
   * Cells after the name, such as origin and state, aligned with the same
   * cells of every other choice. Callers style them (`dim()`, `stateBadge()`).
   */
  columns?: readonly string[];
  checked?: boolean;
};

type Config<T> = {
  message: string;
  choices: readonly PickChoice<T>[];
  multiple: boolean;
  pageSize?: number;
};

const matches = (choice: PickChoice<unknown>, search: string) => {
  const text = stripVTControlCharacters(
    [choice.name, ...(choice.columns ?? [])].join(" "),
  ).toLowerCase();

  return words(search.toLowerCase()).every((term) => text.includes(term));
};

const prompt = createPrompt(
  <T>(config: Config<T>, done: (value: T[]) => void) => {
    const theme = makeTheme({ prefix: promptTheme.prefix });
    const [status, setStatus] = useState<"idle" | "done">("idle");
    const prefix = usePrefix({ status, theme });
    const [search, setSearch] = useState("");
    const [checked, setChecked] = useState<ReadonlySet<number>>(
      new Set(
        config.choices.flatMap((choice, index) =>
          choice.checked ? [index] : [],
        ),
      ),
    );

    const [active, setActive] = useState(0);
    const [error, setError] = useState<string>();
    const nameWidth = useMemo(
      () =>
        Math.min(
          MAX_CHOICE_NAME_WIDTH,
          Math.max(0, ...config.choices.map((choice) => choice.name.length)),
        ),
      [],
    );

    // Measured over every choice, so columns stay put while the list filters.
    const columnWidths = useMemo(() => {
      const widths: number[] = [];
      for (const choice of config.choices) {
        (choice.columns ?? []).forEach((cell, index) => {
          widths[index] = Math.max(widths[index] ?? 0, visibleWidth(cell));
        });
      }

      return widths;
    }, []);

    const visible = useMemo(
      () =>
        config.choices
          .map((choice, index) => ({ choice, index }))
          .filter(({ choice }) => matches(choice, search)),
      [search],
    );

    useKeypress((key, rl) => {
      if (status !== "idle") {
        return;
      }

      const restore = () => {
        rl.clearLine(0);
        rl.write(search);
      };

      if (isEnterKey(key)) {
        const current = visible[active];
        const single = current ? [current.choice] : [];
        const values = config.multiple
          ? [...checked]
              .sort((a, b) => a - b)
              .flatMap((i) => config.choices[i] ?? [])
          : single;

        if (!values.length) {
          setError(
            config.multiple
              ? "Select at least one item with space."
              : "No matching item.",
          );

          restore();

          return;
        }

        setStatus("done");
        done(values.map((choice) => choice.value));
      } else if (isUpKey(key) || isDownKey(key)) {
        restore();
        if (!visible.length) {
          return;
        }

        const offset = isUpKey(key) ? -1 : 1;
        // The list stops at both ends instead of wrapping around.
        setActive(Math.min(visible.length - 1, Math.max(0, active + offset)));
      } else if (config.multiple && (isSpaceKey(key) || isTabKey(key))) {
        restore();
        const item = visible[active];
        if (!item) {
          return;
        }

        const next = new Set(checked);
        if (next.has(item.index)) {
          next.delete(item.index);
        } else {
          next.add(item.index);
        }

        setChecked(next);
        setError(undefined);
      } else {
        setSearch(rl.line);
        setActive(0);
        setError(undefined);
      }
    });

    const message = theme.style.message(config.message, status);
    if (status === "done") {
      const names = config.multiple
        ? [...checked].map((i) => config.choices[i]?.name).join(", ")
        : (visible[active]?.choice.name ?? "");

      return `${prefix} ${message} ${promptTheme.style.answer(names)}`;
    }

    const page = visible.length
      ? usePagination({
          items: visible,
          active,
          pageSize: config.pageSize ?? DEFAULT_PICKER_PAGE_SIZE,
          loop: false,
          renderItem({ item, isActive }) {
            const cursor = isActive ? promptTheme.icon.cursor : " ";
            const mark = checked.has(item.index) ? selected("◉ ") : "◯ ";
            const box = config.multiple ? mark : "";

            const padded = item.choice.name.padEnd(nameWidth);
            const name = isActive
              ? promptTheme.style.highlight(padded)
              : padded;

            // Leave a column spare so the terminal never wraps a row.
            const room =
              (process.stdout.columns || FALLBACK_TERMINAL_COLUMNS) -
              1 -
              PICKER_ROW_CHROME_WIDTH -
              box.length -
              nameWidth -
              2;

            const cells = item.choice.columns ?? [];
            const text = cells
              .map((cell, index) =>
                index === cells.length - 1
                  ? cell
                  : pad(cell, columnWidths[index] ?? 0),
              )
              .join("  ");

            const hint =
              text && room > MIN_HINT_ROOM ? `  ${truncate(text, room)}` : "";

            return `${cursor} ${box}${name}${hint}`;
          },
        })
      : styleText("dim", "  No matches");

    const filter = search
      ? styleText("bold", search)
      : styleText("dim", "type to filter");

    const keys = [
      ["↑↓", "move"] as const,
      ...(config.multiple ? [["space", "select"] as const] : []),
      ["⏎", config.multiple ? `confirm (${checked.size})` : "choose"] as const,
    ]
      .map(
        ([key, action]) =>
          `${styleText("bold", key)} ${styleText("dim", action)}`,
      )
      .join(styleText("dim", " • "));

    return [
      `${prefix} ${message} ${filter}`,
      [page, keys, ...(error ? [theme.style.error(error)] : [])].join("\n") +
        cursorHide,
    ];
  },
);

export function interactiveTerminal() {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

/** A searchable list: type to filter, space to select, enter to confirm. */
export async function pickMany<T>(
  message: string,
  choices: readonly PickChoice<T>[],
  options: { empty?: string } = {},
): Promise<T[]> {
  if (!choices.length) {
    throw new NothingToDoError(options.empty ?? "Nothing to choose from.");
  }

  return prompt({ message, choices, multiple: true });
}

/**
 * Prompts for exactly one typed choice; an empty list throws NothingToDoError.
 */
export async function pickOne<T>(
  message: string,
  choices: readonly PickChoice<T>[],
  options: { empty?: string } = {},
): Promise<T> {
  if (!choices.length) {
    throw new NothingToDoError(options.empty ?? "Nothing to choose from.");
  }

  const [value] = await prompt({ message, choices, multiple: false });

  return defined(value, "Nothing was chosen");
}
