import { shellWord } from "../platform.js";
import type { RuntimeContext } from "../runtime.js";
import { adapters } from "../harnesses/registry.js";
import type { Harness } from "../harnesses/types.js";
import type {
  InventoryItem,
  InventoryState,
} from "../features/inventory/index.js";
import type { CatalogAsset } from "../features/asset-kinds/index.js";
import { assetPage, type ListOptions } from "./asset-list.js";
import { displayPath } from "./output.js";
import {
  badge,
  bold,
  clean,
  dim,
  hint,
  ok,
  originLabel,
  plural,
  section,
  table,
} from "./format.js";

export const harnessNames = (harnesses: readonly Harness[]) =>
  harnesses.map((h) => adapters[h].name).join(", ");

export type ListFilter = {
  installed?: boolean;
  disabled?: boolean;
};

const listGroup = (state: InventoryState) =>
  state === "disabled" ? state : "installed";

/** Outdated assets look pending, modified ones look clashed, Hooks that can't run look skipped. */
function badgeState(state: InventoryState) {
  if (state === "outdated") {
    return "pending";
  }

  if (state === "cant-run" || state === "not-shared") {
    return "skipped";
  }

  return state === "modified" ? "clash" : state;
}

/** Installed first, then disabled; no filter means both. */
export function assetListing(
  items: readonly InventoryItem[],
  filter: ListFilter,
): InventoryItem[] {
  const order = ["installed", "disabled"] as const;
  const wanted = order.filter((group) => filter[group]);

  return order
    .filter((group) => !wanted.length || wanted.includes(group))
    .flatMap((group) =>
      items.filter((item) => listGroup(item.state) === group),
    );
}

const stateLabel: Record<InventoryState, string> = {
  installed: "installed",
  disabled: "disabled",
  pending: "pending",
  "cant-run": "can't run",
  "no-version": "no version for your tools",
  outdated: "update available",
  clash: "clash",
  modified: "edited by hand",
  "not-shared": "no longer shared",
  removing: "pending removal",
};

/** A state as a table or picker shows it: colored by how much it needs attention. */
export function stateBadge(state: InventoryState) {
  return badge(badgeState(state), stateLabel[state]);
}

/** One table of what is selected and installed, with an optional path listing. */
export function renderInventory(
  items: readonly InventoryItem[],
  options: { paths?: boolean; heading?: string; runtime: RuntimeContext },
): string[] {
  const output: string[] = [];
  if (options.heading) {
    output.push(`${section(options.heading)} ${dim(`(${items.length})`)}`);
  }

  output.push(
    ...table(
      items.map((item) => [
        bold(item.installedName) +
          (item.installedName !== item.name ? dim(" (renamed)") : ""),
        item.origin,
        dim(item.via.join(", ") || "—"),
        dim(
          item.harnesses.length
            ? item.harnesses.map((h) => adapters[h].name).join(", ")
            : "—",
        ),
        stateBadge(item.state),
      ]),
      { header: ["Name", "Origin", "Via", "Installed in", "State"], flex: 2 },
    ),
  );

  if (options.paths) {
    for (const item of items) {
      if (!item.paths.length) {
        continue;
      }

      output.push(
        "",
        `  ${bold(item.installedName)}${item.installedName !== item.name ? dim(` · published as ${item.name}`) : ""}`,
      );

      for (const path of item.paths) {
        output.push(dim(`    ${displayPath(path, options.runtime)}`));
      }
    }
  }

  return output;
}

/** Follow-up advice for states that need action. */
export function inventoryHints(items: readonly InventoryItem[]): string[] {
  const output: string[] = [];
  const count = (state: InventoryState) =>
    items.filter((item) => item.state === state).length;

  if (count("pending") || count("outdated") || count("removing")) {
    output.push(
      hint("barndog sync", "Next") +
        dim(
          `  to apply ${plural(count("pending") + count("outdated") + count("removing"), "pending change")}`,
        ),
    );
  }

  if (count("modified")) {
    output.push(
      hint("barndog doctor", "Fix") +
        dim(`  to restore ${plural(count("modified"), "hand-edited asset")}`),
    );
  }

  if (count("not-shared")) {
    output.push(
      hint("barndog doctor", "Tip") +
        dim(
          `  to keep or remove ${plural(count("not-shared"), "asset")} no longer shared with you`,
        ),
    );
  }

  if (count("clash")) {
    output.push(
      hint("barndog sync", "Fix") +
        dim("  in a terminal to choose how to resolve name clashes"),
    );
  }

  if (count("cant-run")) {
    output.push(
      hint("barndog doctor", "Fix") +
        dim(
          `  to see what ${plural(count("cant-run"), "Hook")} ${count("cant-run") === 1 ? "needs" : "need"} to run`,
        ),
    );
  }

  return output;
}

/** The command a next-page hint repeats, and the shell it is typed into. */
export type NextPage = { command: string; platform: NodeJS.Platform };

/**
 * Returns a filtered catalog table and paging hints, marking selected IDs; does
 * not write output.
 */
export function renderCatalog(
  rows: CatalogAsset[],
  options: ListOptions,
  next: NextPage,
  installedIds: ReadonlySet<string>,
): string[] {
  const page = assetPage(rows, options);
  if (!page.total) {
    return [dim("No matching assets.")];
  }

  if (!page.rows.length) {
    return [
      `Page ${options.page} is empty. Choose a page from 1 to ${page.pages}.`,
    ];
  }

  // Only Cloud has version numbers; local and Git assets are identified by a hash.
  const versioned = page.rows.some((row) => row.version.label === undefined);
  const output = table(
    page.rows.map((row) => [
      `${installedIds.has(row.id) ? ok("✔") : " "} ${bold(clean(row.name))}`,
      originLabel(row.origin),
      ...(versioned
        ? [dim(row.version.label ? "—" : `v${row.version.number}`)]
        : []),
      dim(clean(row.version.description)),
    ]),
    {
      header: [
        "  Name",
        "Origin",
        ...(versioned ? ["Ver"] : []),
        "Description",
      ],
    },
  );

  output.push(
    "",
    dim(
      `Showing ${page.start + 1}–${page.start + page.rows.length} of ${page.total}${page.pages > 1 ? ` · page ${options.page}/${page.pages}` : ""}${installedIds.size ? " · ✔ selected on this machine" : ""}`,
    ),
  );

  if (options.page < page.pages) {
    const word = (value: string) => shellWord(value, next.platform);
    const filters = `${options.search ? ` ${word(options.search)}` : ""}${options.origin ? ` --origin ${word(options.origin)}` : ""}`;
    output.push(
      hint(`${next.command}${filters} --page ${options.page + 1}`, "Next"),
    );
  }

  return output;
}
