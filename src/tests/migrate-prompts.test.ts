import { stripVTControlCharacters } from "node:util";
import confirm from "@inquirer/confirm";
import { beforeEach, expect, test, vi } from "vitest";

import type {
  MigrateOptions,
  MigrationReport,
  MigrationRow,
} from "../features/migration/migrate.js";
import { createProgram } from "../program.js";

vi.mock("@inquirer/confirm", () => ({ default: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

const server = "https://example.test";

/** Runs `migrate` in a terminal; the fake asks as the real one does before publishing. */
async function runInTerminal(rows: MigrationRow[], args: string[] = []) {
  const migrate = vi.fn(async (options: MigrateOptions) => {
    options.showPlan?.(rows);
    const agreed = !options.confirm || (await options.confirm(rows, server));

    return {
      server,
      dryRun: false,
      rows,
      migrated: agreed,
    } satisfies MigrationReport;
  });

  const write = vi.fn();
  await createProgram({ migrate, write, interactive: true }).parseAsync(
    ["migrate", "--to", server, ...args],
    { from: "user" },
  );

  return {
    migrate,
    output: write.mock.calls.map(([line]) =>
      stripVTControlCharacters(String(line)),
    ),
  };
}

const row = (name: string, origin: string, action: MigrationRow["action"]) => ({
  kind: "skill",
  name,
  origin,
  action,
});

test("in a terminal, migrate shows the plan and asks per destination before publishing", async () => {
  vi.mocked(confirm).mockResolvedValueOnce(true);
  const { output } = await runInTerminal([
    row("one", "org", "publish"),
    row("two", "org", "publish"),
    row("three", "team/web", "publish"),
    row("four", "org", "exists"),
  ]);

  expect(vi.mocked(confirm).mock.calls[0]?.[0]).toMatchObject({
    message: `Publish 2 to org, 1 to team/web and switch this machine to ${server}?`,
    default: false,
  });

  expect(output[0]).toBe("\nBarnDog migrate\n");
  expect(output.at(-1)).toContain(`This machine now uses ${server}`);
});

test("declining in the terminal changes nothing", async () => {
  vi.mocked(confirm).mockResolvedValueOnce(false);
  const { output } = await runInTerminal([row("one", "org", "publish")]);

  expect(output.at(-1)).toBe("Nothing was changed.");
});

test("with nothing left to publish, the question is only about switching", async () => {
  vi.mocked(confirm).mockResolvedValueOnce(true);
  await runInTerminal([row("one", "org", "exists")]);

  expect(vi.mocked(confirm).mock.calls[0]?.[0]).toMatchObject({
    message: `Everything is in Cloud already. Switch this machine to ${server}?`,
  });
});

test("--json neither shows the plan nor asks, even in a terminal", async () => {
  const { migrate, output } = await runInTerminal(
    [row("one", "org", "publish")],
    ["--json"],
  );

  expect(migrate).toHaveBeenCalledWith({ server, dryRun: undefined });
  expect(confirm).not.toHaveBeenCalled();
  expect(JSON.parse(output.join("\n"))).toMatchObject({ migrated: true });
});
