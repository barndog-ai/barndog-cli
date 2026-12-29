/**
 * Narrowing for values whose shape isn't known: parsed JSON, YAML and TOML,
 * especially config files other tools write.
 */

/** Whether `value` is a plain object: not null, not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `value` when it's a plain object, otherwise an empty one: for config files written by other tools. */
export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** The strings in `value` when it's an array, otherwise none. */
export function asStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** The `code` of a Node.js system error, such as `ENOENT`. */
export function errorCode(error: unknown): string | undefined {
  return error instanceof Error &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

/**
 * `value` with the key `from` renamed to `to`, for reading a saved file from
 * before the rename; anything without `from`, or already with `to`, is unchanged.
 */
export function withRenamedKey(
  value: unknown,
  from: string,
  to: string,
): unknown {
  if (!isRecord(value) || !(from in value) || to in value) {
    return value;
  }

  const { [from]: renamed, ...rest } = value;

  return { ...rest, [to]: renamed };
}
