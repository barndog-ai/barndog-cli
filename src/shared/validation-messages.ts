/**
 * Plain-language validation messages. Zod's built-in ones describe the rule
 * for developers ("Invalid string: must match pattern /^[a-z0-9]+…/"); a field
 * whose schema gives no message of its own gets one of these instead, which
 * says how to fix the value. Schemas should still write specific messages for
 * values people type, as the API contract's do.
 */
import { z } from "zod";

type Issue = z.core.$ZodRawIssue;

type IssueWith<Code extends Issue["code"]> = Extract<Issue, { code: Code }>;

const required = "This field is required.";

const fallback = "Enter a valid value.";

const count = (value: number | bigint) => value.toLocaleString("en-US");

/** “a”, “b” and “c”, or with "or" for a choice. */
function quoted(values: readonly unknown[], conjunction = "and") {
  const names = values.map((value) => `“${String(value)}”`);
  const last = names.pop() ?? "";

  return names.length ? `${names.join(", ")} ${conjunction} ${last}` : last;
}

/** What a size limit counts, by the issue's `origin`. */
const measures: Partial<Record<string, "characters" | "items" | "number">> = {
  string: "characters",
  array: "items",
  set: "items",
  number: "number",
  int: "number",
  bigint: "number",
};

function tooSmall(issue: IssueWith<"too_small">) {
  const minimum = Number(issue.minimum);
  const measure = measures[issue.origin];

  if (measure === "characters") {
    return minimum <= 1
      ? required
      : `Use at least ${count(minimum)} characters.`;
  }

  if (measure === "items") {
    return minimum <= 1
      ? "Add at least one."
      : `Add at least ${count(minimum)}.`;
  }

  if (measure === "number") {
    return issue.inclusive === false
      ? `Use a number above ${count(minimum)}.`
      : `Use ${count(minimum)} or more.`;
  }

  return "This value is too small.";
}

function tooBig(issue: IssueWith<"too_big">) {
  const maximum = Number(issue.maximum);
  const measure = measures[issue.origin];

  if (measure === "characters") {
    return `Use ${count(maximum)} characters or fewer.`;
  }

  if (measure === "items") {
    return `Use ${count(maximum)} or fewer.`;
  }

  if (measure === "number") {
    return issue.inclusive === false
      ? `Use a number below ${count(maximum)}.`
      : `Use ${count(maximum)} or less.`;
  }

  return "This value is too large.";
}

const formats: Partial<
  Record<string, (issue: IssueWith<"invalid_format">) => string>
> = {
  email: () => "Enter a valid email address, like name@company.com.",
  url: () => "Enter a full URL, like https://example.com.",
  uuid: () => "Enter a valid ID, like 123e4567-e89b-42d3-a456-426614174000.",
  datetime: () => "Enter a valid date and time, like 2026-01-31T09:00:00Z.",
  date: () => "Enter a valid date, like 2026-01-31.",
  starts_with: (issue) =>
    `Start with “${"prefix" in issue ? String(issue.prefix) : ""}”.`,
};

function invalidFormat(issue: IssueWith<"invalid_format">) {
  const describe = formats[issue.format];

  if (describe) {
    return describe(issue);
  }

  return issue.input === ""
    ? required
    : "Use only the characters allowed here.";
}

/** What to write instead of a value of the wrong type, by the type expected. */
const types: Partial<Record<string, string>> = {
  string: "Use text.",
  number: "Use a number.",
  int: "Use a whole number.",
  boolean: "Use true or false.",
  array: "Use a list.",
  object: "Use a set of named fields.",
  record: "Use a set of named fields.",
};

function invalidType(issue: IssueWith<"invalid_type">) {
  if (issue.input === undefined || issue.input === null) {
    return required;
  }

  return types[issue.expected] ?? fallback;
}

function invalidValue(issue: IssueWith<"invalid_value">) {
  return issue.values.length === 1
    ? `Use ${quoted(issue.values)}.`
    : `Choose ${quoted(issue.values, "or")}.`;
}

function unrecognizedKeys(issue: IssueWith<"unrecognized_keys">) {
  const noun =
    issue.keys.length > 1 ? "the unsupported fields" : "the unsupported field";

  return `Remove ${noun} ${quoted(issue.keys)}.`;
}

function validationMessage(issue: Issue): string {
  switch (issue.code) {
    case "invalid_type":
      return invalidType(issue);
    case "too_small":
      return tooSmall(issue);
    case "too_big":
      return tooBig(issue);
    case "invalid_format":
      return invalidFormat(issue);
    case "invalid_value":
      return invalidValue(issue);
    case "unrecognized_keys":
      return unrecognizedKeys(issue);
    // Record keys and map entries arrive with their own messages chosen.
    case "not_multiple_of":
      return `Use a multiple of ${count(issue.divisor)}.`;
    case "invalid_key":
    case "invalid_element":
      return issue.issues[0]?.message ?? fallback;
    case "invalid_union":
    case "custom":
      return fallback;
  }
}

/** Makes every schema without its own message use plain-language ones. */
export function configureValidationMessages() {
  z.config({ customError: validationMessage });
}
