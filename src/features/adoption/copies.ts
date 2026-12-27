/** BarnDog's copy of an adopted asset: what it holds, and whether sync installed it. */
import { lstat, readFile } from "node:fs/promises";
import { basename } from "node:path";

import { packageFingerprint } from "@barndog-ai/api-contract/package";

import type { State } from "../../config/state.js";
import { CliError } from "../../errors.js";
import type { RuntimeContext } from "../../runtime.js";
import { ifExists } from "../../shared/files.js";
import { readDirectory } from "../workspace/directory.js";
import type { AdoptedItem } from "./record.js";

/** What BarnDog's copy holds now, to tell later whether someone edited it. */
export async function copyFingerprint(
  item: { kind: AdoptedItem["kind"]; copy: string },
  runtime: RuntimeContext,
) {
  if (item.kind === "mcp") {
    const data = await ifExists(readFile(item.copy));

    return data === null
      ? null
      : packageFingerprint([
          { path: basename(item.copy), data, executable: false },
        ]);
  }

  return (await ifExists(lstat(item.copy))) === null
    ? null
    : packageFingerprint(await readDirectory(item.copy, runtime));
}

/** Refuses to go on when it would delete a copy the developer edited; `force` is the command that does. */
export async function assertCopiesUnedited(
  items: readonly AdoptedItem[],
  force: string,
  runtime: RuntimeContext,
) {
  for (const { kind, name, copy, fingerprint } of items) {
    if (!copy) {
      continue;
    }

    const now = await copyFingerprint({ kind, copy }, runtime);
    if (now !== null && now !== fingerprint) {
      throw new CliError(
        `${copy} changed since ${name} was adopted, and putting your original back would lose those changes.`,
        "Save your changes somewhere else, then use --force",
        { command: force },
      );
    }
  }
}

/** Whether the last sync installed what took an original's place in the tool it came from. */
export function installed(item: AdoptedItem, state: State) {
  if (item.kind === "skill") {
    return state.links.some(
      (link) => link.id === item.assetId && link.harness === item.harness,
    );
  }

  return state.native.some(
    (entry) =>
      entry.id === item.assetId &&
      entry.harness === item.harness &&
      entry.kind === item.kind,
  );
}
