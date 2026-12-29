import type { z } from "zod";

import { CliError } from "../../errors.js";
import { defined } from "../../shared/lookup.js";
import { isRecord } from "../../shared/values.js";

/**
 * A caller-chosen idempotency key. Sending the same key again retries the
 * same write instead of repeating it, so keep it until the write is confirmed.
 */
export type RetryKey = string;

/** The body of a successful response; the client throws ApiError for failures. */
export function responseData<T>(response: { data?: T }): T {
  return defined(response.data, "The server sent an empty response");
}

/**
 * Whether the body has `origin` where the schema wants `owner`: servers used
 * that name until contract 0.4, and this CLI can't work with one that still does.
 */
function namesOwnerOrigin(error: z.ZodError, body: unknown): boolean {
  return error.issues.some(({ path }) => {
    const holder = path
      .slice(0, -1)
      .reduce<unknown>(
        (value, key) =>
          Array.isArray(value) || isRecord(value)
            ? Reflect.get(value, key)
            : undefined,
        body,
      );

    return path.at(-1) === "owner" && isRecord(holder) && "origin" in holder;
  });
}

/**
 * Awaits a typed-client call and validates its body. The client's types come
 * from the server's OpenAPI document and check the request; the schema checks
 * what this server actually sent.
 */
export async function parsed<T>(
  schema: z.ZodType<T>,
  call: Promise<{ data?: unknown }>,
): Promise<T> {
  const body = responseData(await call);
  const result = schema.safeParse(body);
  if (result.success) {
    return result.data;
  }

  if (namesOwnerOrigin(result.error, body)) {
    throw new CliError(
      "This BarnDog server is too old for this CLI.",
      "Ask whoever runs the server to update it. Until then, install the CLI it works with: npm install -g barndog@0.2.5",
      { cause: result.error },
    );
  }

  throw result.error;
}
