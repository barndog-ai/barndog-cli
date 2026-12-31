import { Option, type Command } from "commander";

import type { CommandContext } from "./context.js";
import { assetKinds } from "../features/asset-kinds/index.js";
import { type AssetKind } from "../config/selection.js";
import { CliError } from "../errors.js";
import { pickOne } from "../ui/pick.js";
import { clean, dim, ownerLabel } from "../ui/format.js";
import { stateBadge } from "../ui/assets.js";
import { only } from "../shared/lookup.js";

/**
 * Names are unique only within a scope, so `--owner` picks between scopes
 * that share one. When only one scope has the name, as in a local folder
 * with its single scope, the name alone identifies the asset.
 */
export async function resolveOwner(
  context: Pick<CommandContext, "searchCatalog" | "mode">,
  {
    kind,
    name,
    owner,
    usage,
  }: {
    kind: AssetKind;
    name: string;
    owner: string | undefined;
    /** The command to show when the owner can't be chosen here. */
    usage: string;
  },
): Promise<string> {
  if (owner) {
    return owner;
  }

  const rows = (await context.searchCatalog(kind)).filter(
    (row) => row.name === name || row.id === name,
  );

  if (!rows.length) {
    throw new CliError(
      `No ${assetKinds[kind].one} named ${name} is available to you.`,
      `barndog ${assetKinds[kind].command} search ${name}`,
    );
  }

  return chooseOwner(context, {
    name,
    usage,
    candidates: rows.map((row) => ({
      owner: ownerLabel(row.owner),
      description: row.version.description,
    })),
  });
}

/** Whose asset or document a name means, asking when several owners have it. */
export async function chooseOwner(
  context: Pick<CommandContext, "mode">,
  {
    name,
    candidates,
    usage,
  }: {
    name: string;
    candidates: readonly { owner: string; description: string }[];
    /** The command to show when the owner can't be chosen here. */
    usage: string;
  },
): Promise<string> {
  const labels = [...new Set(candidates.map(({ owner }) => owner))];
  const single = only(labels);
  if (single) {
    return single;
  }

  if (!context.mode.interactive) {
    throw new CliError(
      `${name} exists in several scopes: ${labels.join(", ")}. Choose one with --owner.`,
      `${usage} --owner ${labels[0]}`,
    );
  }

  return pickOne(
    `${name} exists in several scopes. Which one?`,
    labels.map((label) => ({
      value: label,
      name: label,
      columns: [
        dim(
          clean(
            candidates.find(({ owner }) => owner === label)?.description ?? "",
          ),
        ),
      ],
    })),
  );
}

/** Lets the person choose an installed asset when the command was given no name. */
export async function pickInstalled(
  context: Pick<CommandContext, "inventory" | "mode">,
  kind: AssetKind,
  usage: string,
): Promise<{ name: string; owner: string }> {
  if (!context.mode.interactive) {
    throw new CliError(
      `Name the ${assetKinds[kind].one} to use, or run this in a terminal to choose from a list.`,
      usage,
    );
  }

  const items = (await context.inventory()).items.filter(
    (item) => item.kind === kind && item.owner !== "—",
  );

  const item = await pickOne(
    `Choose a ${assetKinds[kind].one}`,
    items.map((item) => ({
      value: item,
      name: item.installedName,
      columns: [dim(item.owner), stateBadge(item.state)],
    })),
    { empty: `No ${assetKinds[kind].one}s are installed on this machine.` },
  );

  return { name: item.name, owner: item.owner };
}

/**
 * `--owner` was `--origin` until 0.3.0. On every command that has it, the old
 * name fails with the new one rather than as an unknown option.
 */
export function explainRenamedOwnerOption(command: Command) {
  if (command.options.some((option) => option.long === "--owner")) {
    command.addOption(
      new Option("--origin <owner>").hideHelp().argParser((value: string) => {
        throw new CliError(
          "--origin is now --owner.",
          `Run the command again with --owner ${value}`,
        );
      }),
    );
  }

  command.commands.forEach(explainRenamedOwnerOption);
}
