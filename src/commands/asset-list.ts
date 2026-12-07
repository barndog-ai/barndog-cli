import { type Command } from "commander";
import { type CommandContext } from "./context.js";
import { type AssetKind } from "../config/selection.js";
import {
  assetListOptions,
  pageOptions,
  filterAssets,
  type ListOptions,
} from "../ui/asset-list.js";
import {
  assetListing,
  inventoryHints,
  type ListFilter,
  renderCatalog,
  renderInventory,
} from "../ui/assets.js";
import { dim, hint, json, plural } from "../ui/format.js";
import { assetKinds } from "../features/asset-kinds/index.js";
import { addArguments } from "./arguments.js";
import { unsetVariableNotes } from "../ui/mcp.js";

type ListCommandOptions = ListFilter & {
  paths?: boolean;
  page: number;
  limit: number;
};

/** `list`: installed and disabled assets of one kind; `search` browses the rest. */
export function registerList(
  command: Command,
  kind: AssetKind,
  context: CommandContext,
) {
  const labels = assetKinds[kind];
  const group = assetKinds[kind].command;
  const addCommand = `barndog ${assetKinds[kind].command} add${addArguments[kind]}`;
  const searchCommand = `barndog ${group} search`;

  const listCommand = command
    .command("list")
    .description(`List installed and disabled ${labels.many}`);

  pageOptions(listCommand)
    .option("--installed", `Only ${labels.many} installed on this machine`)
    .option("--disabled", `Only ${labels.many} you've disabled`)
    .option("--paths", "Show installed folders and configuration files")
    .action(async (options: ListCommandOptions) => {
      const narrowed = options.installed || options.disabled;
      // Only the unfiltered table says how many more `search` has, and that
      // count is a hint: a catalog that won't load leaves it out.
      const [inventory, rows] = await Promise.all([
        context.inventory({ checkVariables: kind === "mcp" }),
        narrowed || context.mode.json
          ? undefined
          : context.searchCatalog(kind).catch(() => undefined),
      ]);

      const items = inventory.items.filter((item) => item.kind === kind);
      const listing = assetListing(items, options);
      if (context.mode.json) {
        return context.write(json(listing));
      }

      const onMachine = new Set(items.map((item) => item.id));
      const more = rows?.filter((row) => !onMachine.has(row.id)).length;

      if (inventory.offline) {
        context.write(dim(`Showing local state only: ${inventory.offline}`));
      }

      if (!listing.length) {
        if (narrowed) {
          context.write(`No ${labels.many} match that filter.`);

          return;
        }

        context.write(`No ${labels.many} on this machine yet.`);
        if (more) {
          context.write(
            hint(searchCommand, "Next") +
              dim(`  to browse ${plural(more, labels.one, labels.many)}`),
          );
        } else if (rows) {
          context.write(hint(addCommand, "Next"));
        }

        return;
      }

      const start = (options.page - 1) * options.limit;
      const page = listing.slice(start, start + options.limit);
      if (!page.length) {
        context.write(
          `Page ${options.page} is empty. Choose a page from 1 to ${Math.ceil(listing.length / options.limit)}.`,
        );

        return;
      }

      for (const line of renderInventory(page, {
        ...options,
        runtime: context.runtime,
      })) {
        context.write(line);
      }

      if (listing.length > options.limit) {
        const flags = (["installed", "disabled"] as const)
          .filter((flag) => options[flag])
          .map((flag) => ` --${flag}`)
          .join("");

        context.write(
          "\n" +
            dim(
              `Showing ${start + 1}–${start + page.length} of ${listing.length}`,
            ),
        );

        if (start + page.length < listing.length) {
          context.write(
            hint(
              `barndog ${group} list${flags} --page ${options.page + 1}`,
              "Next",
            ),
          );
        }
      }

      for (const line of unsetVariableNotes(page)) {
        context.write(line);
      }

      const hints = inventoryHints(page);
      if (hints.length) {
        context.write(["", ...hints].join("\n"));
      } else if (more) {
        context.write(
          "\n" +
            hint(searchCommand, "Tip") +
            dim(`  to browse ${more} more available`),
        );
      }
    });
}

/** `search`: the kind's published catalog, filtered locally. */
export function registerSearch(
  command: Command,
  kind: AssetKind,
  context: CommandContext,
) {
  const labels = assetKinds[kind];
  const group = assetKinds[kind].command;

  const search = async (
    assetKind: AssetKind,
    query: string | undefined,
    options: Omit<ListOptions, "search">,
  ) => {
    const [rows, inventory] = await Promise.all([
      context.searchCatalog(assetKind),
      context.inventory().catch(() => undefined),
    ]);

    const selected = new Set(
      inventory?.items
        .filter((item) => item.state !== "removing")
        .map((item) => item.id) ?? [],
    );

    // JSON gets the same matches the table shows, all pages at once.
    if (context.mode.json) {
      return context.write(
        json(
          filterAssets(rows, { ...options, search: query }).map((row) => ({
            ...row,
            selected: selected.has(row.id),
          })),
        ),
      );
    }

    for (const line of renderCatalog(
      rows,
      { ...options, search: query },
      {
        command: `barndog ${group} search`,
        platform: context.runtime.platform,
      },
      selected,
    )) {
      context.write(line);
    }
  };

  assetListOptions(
    command
      .command("search [query]")
      .description(`Browse ${labels.many} published in your workspace`),
    false,
  ).action((query: string | undefined, options: ListOptions) =>
    search(kind, query ?? options.search, options),
  );
}
