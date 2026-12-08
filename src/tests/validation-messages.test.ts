import { describe, expect, it, test } from "vitest";
import { z } from "zod";

import { friendlyMessage } from "../errors.js";

// src/tests/setup.ts applies the messages, as src/cli.ts does at startup.
const message = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues[0]?.message;

describe("plain-language validation messages", () => {
  it.each([
    [z.string().min(1), "", "This field is required."],
    [z.string().min(3), "ab", "Use at least 3 characters."],
    [z.string().max(4000), "x".repeat(4001), "Use 4,000 characters or fewer."],
    [z.string(), undefined, "This field is required."],
    [z.string(), null, "This field is required."],
    [z.string(), 7, "Use text."],
    [z.number(), "seven", "Use a number."],
    [z.int(), 1.5, "Use a whole number."],
    [z.boolean(), "yes", "Use true or false."],
    [z.array(z.string()), {}, "Use a list."],
    [z.object({}), [], "Use a set of named fields."],
    [z.bigint(), 1, "Enter a valid value."],
    [z.number().min(1), 0, "Use 1 or more."],
    [z.number().gt(1), 1, "Use a number above 1."],
    [z.number().max(10), 11, "Use 10 or less."],
    [z.number().lt(10), 10, "Use a number below 10."],
    [z.number().multipleOf(5), 7, "Use a multiple of 5."],
    [z.array(z.string()).min(1), [], "Add at least one."],
    [z.array(z.string()).min(2), ["x"], "Add at least 2."],
    [
      z.array(z.string()).max(30),
      Array<string>(31).fill("x"),
      "Use 30 or fewer.",
    ],
    [z.date().min(new Date(1)), new Date(0), "This value is too small."],
    [z.date().max(new Date(0)), new Date(1), "This value is too large."],
    [
      z.email(),
      "someone",
      "Enter a valid email address, like name@company.com.",
    ],
    [z.url(), "example", "Enter a full URL, like https://example.com."],
    [
      z.uuid(),
      "nope",
      "Enter a valid ID, like 123e4567-e89b-42d3-a456-426614174000.",
    ],
    [
      z.iso.datetime(),
      "soon",
      "Enter a valid date and time, like 2026-01-31T09:00:00Z.",
    ],
    [z.iso.date(), "soon", "Enter a valid date, like 2026-01-31."],
    [z.string().startsWith("sk-"), "key", "Start with “sk-”."],
    [
      z.string().regex(/^[a-z]+$/),
      "ABC",
      "Use only the characters allowed here.",
    ],
    [z.string().regex(/^[a-z]+$/), "", "This field is required."],
    [
      z.enum(["always", "on-demand"]),
      "never",
      "Choose “always” or “on-demand”.",
    ],
    [z.enum(["a", "b", "c"]), "d", "Choose “a”, “b” or “c”."],
    [z.literal("ok"), "no", "Use “ok”."],
    [z.union([z.number(), z.boolean()]), "x", "Enter a valid value."],
    [z.string().refine(() => false), "x", "Enter a valid value."],
    [
      z.object({ a: z.string() }).strict(),
      { a: "x", b: 1 },
      "Remove the unsupported field “b”.",
    ],
    [
      z.object({ a: z.string() }).strict(),
      { a: "x", b: 1, c: 2 },
      "Remove the unsupported fields “b” and “c”.",
    ],
    [
      z.record(z.string().regex(/^[A-Z_]+$/, "Use capitals."), z.string()),
      { lower: "x" },
      "Use capitals.",
    ],
    [z.map(z.string(), z.number()), new Map([["a", "x"]]), "Use a number."],
  ])("%#: %s", (schema, value, expected) => {
    expect(message(schema, value)).toBe(expected);
  });

  it("keep messages schemas write themselves", () => {
    expect(message(z.string().min(1, "Name the server."), "")).toBe(
      "Name the server.",
    );
  });

  it("never show Zod's built-in wording", () => {
    for (const [schema, value] of [
      [z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), "Base Principles"],
      [z.string().min(1), ""],
      [z.object({ a: z.string() }), {}],
    ] as const) {
      expect(message(schema, value)).not.toMatch(
        /Invalid|Too (small|big)|expected|pattern/,
      );
    }
  });
});

test("friendlyMessage reads several validation issues as sentences", () => {
  const result = z
    .object({
      name: z.string().min(1),
      args: z.array(z.string()),
      origin: z.string().refine(() => false, "origin needs a type"),
    })
    .safeParse({ name: "", args: "x", origin: "org" });

  expect(friendlyMessage(result.error)).toBe(
    "name: This field is required. args: Use a list. origin: origin needs a type.",
  );
});
