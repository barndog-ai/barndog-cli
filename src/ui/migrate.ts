import confirm from "@inquirer/confirm";

import type { MigrationRow } from "../features/migration/migrate.js";
import { dim, heading, ok, table, warn, bold } from "./format.js";
import { promptTheme } from "./theme.js";

const actionStyles: Record<MigrationRow["action"], (text: string) => string> = {
  publish: ok,
  exists: dim,
  invalid: warn,
  "missing-scope": warn,
  forbidden: warn,
};

/** The plan `migrate` shows before it publishes anything, or as its dry run. */
export function renderMigrationPlan(
  rows: readonly MigrationRow[],
  { dryRun }: { dryRun: boolean },
): string[] {
  return [
    `\n${heading(dryRun ? "migrate --dry-run" : "migrate")}\n`,
    ...table(
      rows.map((row) => [
        actionStyles[row.action](row.action),
        dim(row.kind),
        bold(row.name),
        row.origin,
        dim(row.detail ?? ""),
      ]),
      { header: ["Action", "Kind", "Name", "Origin", ""] },
    ),
    "",
  ];
}

/** `Publish 10 to org, 2 to team/web and switch this machine to <server>?` */
function migrationQuestion(
  rows: readonly MigrationRow[],
  server: string,
): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.action === "publish") {
      counts.set(row.origin, (counts.get(row.origin) ?? 0) + 1);
    }
  }

  if (!counts.size) {
    return `Everything is in Cloud already. Switch this machine to ${server}?`;
  }

  const targets = [...counts].map(([origin, count]) => `${count} to ${origin}`);

  return `Publish ${targets.join(", ")} and switch this machine to ${server}?`;
}

export function confirmMigration(
  rows: readonly MigrationRow[],
  server: string,
): Promise<boolean> {
  return confirm({
    message: migrationQuestion(rows, server),
    default: false,
    theme: promptTheme,
  });
}
