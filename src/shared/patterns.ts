/**
 * Identifier shapes and text formats that several modules check. Each is
 * defined once here so the copies can't drift apart; `src/tests/patterns.test.ts`
 * covers them.
 */

import { MAX_ASSET_NAME_LENGTH } from "./constants.js";

/** A UUIDv4 in either case, such as `729b9d5a-4a8c-4aa7-9b8d-975a55ac373e`. */
export const UUID_V4 =
  /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

/**
 * A full SHA-1 Git object name in lowercase, as Git prints it:
 * `3f786850e387550fdab836ed7e6dc881de23001b`. SHA-256 repositories use 64
 * digits and don't match.
 */
export const GIT_OBJECT_ID = /^[\da-f]{40}$/;

/**
 * An asset, folder or slug name: lowercase letters and digits in words joined by
 * single hyphens, such as `code-review` or `team2`. Never `-a`, `a--b` or `A`.
 */
export const NAME = /^[a-z\d]+(?:-[a-z\d]+)*$/;

/**
 * Whether `name` can be an asset's folder and installed name: {@link NAME}, at
 * most 64 characters.
 */
export const validAssetName = (name: string) =>
  NAME.test(name) && name.length <= MAX_ASSET_NAME_LENGTH;

/**
 * An MCP server name as coding tools accept it: letters, digits, `_` and `-`,
 * such as `my_server` or `GitHub`. Tools name its tools after it
 * (`mcp__my_server__search`), so BarnDog keeps it as written.
 */
export const MCP_NAME = /^[\w-]+$/;

/** Whether `name` can be an MCP server's name: {@link MCP_NAME}, at most 64 characters. */
export const validMcpName = (name: string) =>
  MCP_NAME.test(name) && name.length <= MAX_ASSET_NAME_LENGTH;

/** Turns any text into a {@link NAME}-shaped slug: `Team A/Review!` → `team-a-review`. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z\d]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * YAML front matter at the very start of a Markdown file, optionally after a
 * byte-order mark, with LF or CRLF line endings:
 *
 * ```text
 * ---
 * name: code-review
 * description: Reviews a diff
 * ---
 * Body…
 * ```
 */
const FRONT_MATTER = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;

/**
 * Front matter split into original fences, YAML and body so edits can preserve
 * surrounding text.
 */
export type FrontMatter = {
  /** The opening `---` line, including any byte-order mark and its line break. */
  open: string;
  /** The YAML between the fences, without their line breaks. */
  yaml: string;
  /** The closing `---` line with its line break, if there is one. */
  close: string;
  /** Everything after the closing fence. */
  body: string;
};

/** Splits a Markdown file into its front matter and body; null when there is none. */
export function splitFrontMatter(text: string): FrontMatter | null {
  const match = FRONT_MATTER.exec(text);
  if (!match) {
    return null;
  }

  const [whole, open = "", yaml = "", close = ""] = match;

  return { open, yaml, close, body: text.slice(whole.length) };
}

/** A top-level `name:` line in YAML, such as `name: code-review` or `name : x`. */
const NAME_LINE = /^name[ \t]*:.*$/m;

/**
 * The first word of the top-level `name:` in a YAML document: `name: code-review`
 * → `code-review`; undefined when there is no such line or it has no value.
 */
export function yamlName(yaml: string): string | undefined {
  const line = NAME_LINE.exec(yaml)?.[0];
  const value = line?.slice(line.indexOf(":") + 1).replaceAll("\t", " ");

  return value?.trim().split(" ")[0] || undefined;
}

/**
 * Sets the top-level `name:` in a YAML document (a `hook.yaml`, or the front
 * matter of a `SKILL.md`), adding it as the first line when there is none.
 * Only the first `name:` at the start of a line changes; nested keys are indented
 * and left alone.
 */
export function setYamlName(yaml: string, name: string): string {
  return NAME_LINE.test(yaml)
    ? yaml.replace(NAME_LINE, () => `name: ${name}`)
    : `name: ${name}\n${yaml}`;
}

/** A run of whitespace: spaces, tabs or line breaks. */
const WHITESPACE = /\s+/;

/**
 * The words in some text, split on any whitespace: `"  code\treview "` →
 * `["code", "review"]`; none for blank text.
 */
export const words = (text: string): string[] =>
  text.split(WHITESPACE).filter(Boolean);

/** A positive whole number as typed on the command line: `1`, `20`; never `0`, `01` or `1.5`. */
export const POSITIVE_INTEGER = /^[1-9]\d*$/;

/**
 * A name in CONSTANT_CASE, such as an environment variable (`API_KEY`) or an
 * error code (`KNOWLEDGE_NOT_FOUND`).
 */
export const CONSTANT_CASE = /^[A-Z][\dA-Z_]*$/;

/**
 * The name inside a tool's environment variable reference (`${API_KEY}`,
 * `{env:api_key}`, `$_TOKEN2`): a letter or underscore (a word character
 * that isn't a digit), then word characters. Unanchored and without flags, for
 * building those reference patterns from its `source`.
 */
export const VARIABLE_NAME = /[^\W\d]\w*/;

/** An origin selector's scope type (`org`, `team`, `repo`, `dev`) and the slug or ID after it. */
export type OriginSelector = { type: string; value?: string };

/**
 * Splits an origin selector at its first `/` or `:`: `team/review` and
 * `team:review` → `{ type: "team", value: "review" }`; `org` → `{ type: "org" }`.
 * The value keeps any further separators: `repo/a/b` → `a/b`.
 */
export function splitOrigin(selector: string): OriginSelector {
  const separator = selector.search(/[/:]/);

  return separator < 0
    ? { type: selector }
    : {
        type: selector.slice(0, separator),
        value: selector.slice(separator + 1),
      };
}
