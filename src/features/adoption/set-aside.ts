/**
 * Choosing a workspace asset over the developer's own of the same name: theirs
 * moves out of every coding tool into `~/.barndog/adoptions/`, and a sync
 * installs the workspace's in its place. `barndog restore` brings it back.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { barndogPaths } from "../../config/paths.js";
import { readState } from "../../config/state.js";
import { CliError, friendlyMessage } from "../../errors.js";
import type { Harness } from "../../harnesses/registry.js";
import type { RuntimeContext } from "../../runtime.js";
import { synchronize } from "../environment/sync.js";
import { locked } from "../environment/transaction.js";
import { nativeAssetKey } from "../native/asset-key.js";
import { installed } from "./copies.js";
import { backUpSettings, findOriginal, takeOut } from "./originals.js";
import {
  assertNoneUnfinished,
  summary,
  writeAdoption,
  type AdoptedAsset,
  type AdoptedItem,
  type Adoption,
  type WorkspaceAsset,
} from "./record.js";
import { restore } from "./restore.js";

/** The developer's own assets to set aside, and the workspace asset to install instead. */
export type SetAsideTarget = {
  asset: WorkspaceAsset;
  /** The name both want. */
  name: string;
  /** The tools that have the developer's own. */
  harnesses: readonly Harness[];
};

export type SetAsideResult = {
  installed: WorkspaceAsset;
  /** The developer's own, as `barndog restore` puts them back. */
  setAside: AdoptedAsset[];
};

async function originalsOf(
  { asset, name, harnesses }: SetAsideTarget,
  backups: string,
  home: string,
): Promise<AdoptedItem[]> {
  const items: AdoptedItem[] = [];
  for (const harness of harnesses) {
    const place = { harness, kind: asset.kind, name };
    const original = await findOriginal(place, home);
    if (original) {
      items.push({
        ...place,
        key: nativeAssetKey(place),
        description: "",
        assetId: asset.id,
        original,
        backup:
          original.type === "folder" ? join(backups, harness, name) : undefined,
        undone: false,
      });
    }
  }

  return items;
}

async function apply(record: Adoption, runtime: RuntimeContext) {
  const { home } = runtime;

  await backUpSettings(record, home);
  await writeAdoption(record, home);
  for (const { harness, original, backup } of record.items) {
    await takeOut(harness, original, backup);
  }

  await synchronize(undefined, runtime, undefined, { prompt: false });

  const state = await readState(home);
  const missing = record.items.filter((item) => !installed(item, state));
  if (missing.length) {
    throw new CliError(
      `BarnDog couldn't install ${missing.map((item) => item.key).join(", ")}, so yours was put back.`,
      "barndog doctor",
    );
  }

  record.status = "applied";
  await writeAdoption(record, home);
}

/** Replaces the developer's own with the workspace's; on any failure, puts theirs back. */
export async function setAside(
  target: SetAsideTarget,
  runtime: RuntimeContext,
): Promise<SetAsideResult> {
  const { home } = runtime;

  return locked(runtime, async () => {
    await assertNoneUnfinished(home);

    const id = randomUUID();
    const items = await originalsOf(
      target,
      barndogPaths(home).adoption(id).skills,
      home,
    );

    // Theirs is gone already, so the workspace's only has to install.
    if (!items.length) {
      await synchronize(undefined, runtime, undefined, { prompt: false });

      return { installed: target.asset, setAside: [] };
    }

    const record: Adoption = {
      id,
      createdAt: new Date().toISOString(),
      status: "pending",
      files: [],
      items,
      instead: target.asset,
    };

    // Written before anything changes, so restoring can always find what moved.
    await writeAdoption(record, home);

    try {
      await apply(record, runtime);
    } catch (error) {
      await restore(record, record.items, runtime).catch(
        (undoError: unknown) => {
          throw new CliError(
            `Replacing your ${target.name} failed (${friendlyMessage(error)}), and putting it back failed too: ${friendlyMessage(undoError)}`,
            `barndog restore ${target.name}`,
            { cause: error },
          );
        },
      );

      throw error;
    }

    return { installed: target.asset, setAside: summary(record).items };
  });
}
