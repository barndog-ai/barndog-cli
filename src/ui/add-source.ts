/** Where `skills add` and `hooks add` read from: a plain folder on this machine, or a Git repository. */
import { dirname, join } from "node:path";

import { CliError } from "../errors.js";
import { assetKinds } from "../features/asset-kinds/index.js";
import type { PackageKind } from "../config/selection.js";
import {
  assertSourceExists,
  plainFolder,
  readFolder,
  removeImported,
  type MovedFolder,
} from "../features/imports/folder.js";
import {
  fetchRemote,
  parseLocation,
  type RemoteRepo,
} from "../features/imports/remote.js";
import { adapters, hookHarnesses, nativeFile } from "../harnesses/registry.js";
import { pathsFor } from "../platform.js";
import type { RuntimeContext } from "../runtime.js";
import { isInside } from "../shared/files.js";
import type { AddContext, AddOptions } from "./add-asset.js";
import { bold, dim, ok } from "./format.js";

/** `folder` is null for a repository. */
export type AddSource = { location: string; folder: string | null };

export async function findSource(
  location: string,
  runtime: RuntimeContext,
): Promise<AddSource> {
  assertSourceExists(location, runtime);

  return { location, folder: await plainFolder(location, runtime) };
}

/** Reads a plain folder in place; anything else is fetched with Git, which asks for credentials only if `allowPrompt`. */
export async function withSource<T>(
  { location, folder }: AddSource,
  { allowPrompt }: { allowPrompt: boolean },
  runtime: RuntimeContext,
  use: (remote: RemoteRepo) => Promise<T>,
): Promise<T> {
  return folder
    ? use(await readFolder(folder, runtime))
    : fetchRemote(parseLocation(location), { allowPrompt }, use, runtime);
}

export function assertFolderOptions(
  kind: PackageKind,
  options: AddOptions,
  folder: string | null,
) {
  if (!folder && (options.copy || options.move)) {
    throw new CliError(
      `--${options.copy ? "copy" : "move"} only applies when adding from a local folder.`,
    );
  }

  if (folder && options.updates && options.updates !== "fork") {
    throw new CliError(
      "A plain folder has no history to update from, so --updates doesn't apply.",
      `barndog ${assetKinds[kind].command} add <folder> --copy`,
    );
  }
}

/**
 * Loose scripts inside a coding tool's own folder already run there, so a copy
 * would run them a second time. Adopting takes the originals out.
 */
export function assertNotToolFolder(
  folder: string | null,
  { home, platform }: RuntimeContext,
) {
  const paths = pathsFor(platform);
  const owner =
    folder &&
    hookHarnesses.find((harness) =>
      isInside(dirname(nativeFile(harness, "hook", home)), folder, paths),
    );

  if (owner) {
    throw new CliError(
      `${adapters[owner].name} already runs the Hooks in ${folder}, so adding them would run them twice.`,
      "barndog adopt",
    );
  }
}

export async function folderTransfer(
  count: number,
  options: AddOptions,
  context: AddContext,
): Promise<"copy" | "move"> {
  if (options.move) {
    return "move";
  }

  if (options.copy || !context.interactive) {
    return "copy";
  }

  const chosen = await context.prompts.chooseOne(
    `Copy or move ${count === 1 ? "it" : "them"} into your workspace?`,
    [
      {
        name: "Copy",
        value: "copy",
        description:
          "Leaves the original where it is. Later edits to it won't carry over.",
      },
      {
        name: "Move",
        value: "move",
        description:
          "Deletes the imported files from the original folder once they're in your workspace.",
      },
    ],
    "copy",
  );

  return chosen === "move" ? "move" : "copy";
}

/** Why a moved folder is still there, after its path. */
const leftInPlace: Record<Exclude<MovedFolder, "gone">, string> = {
  "has-other-files": "has other files, so it was left in place.",
  "current-folder": "is your current folder, so it was left in place, empty.",
};

/** Deletes a moved asset's files from where they were, and says what's left; returns that as notes. */
export async function finishMove(
  moved: {
    name: string;
    folder: string;
    root: string;
    entries: readonly { path: string }[];
  },
  context: AddContext,
): Promise<string[]> {
  const original = join(moved.folder, moved.root);
  const left = await removeImported(original, moved.entries, context.runtime);
  context.write(`${ok("✔")} Moved ${bold(moved.name)} into your workspace`);
  if (left === "gone") {
    return [];
  }

  const note = `${original} ${leftInPlace[left]}`;
  context.write(dim(`  ${note}`));

  return [note];
}
