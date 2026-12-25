import { rm } from "node:fs/promises";

import { readState, type State } from "../../config/state.js";
import type { RuntimeContext } from "../../runtime.js";
import type {
  ForeignResolver,
  ReservedName,
} from "../environment/foreign-names.js";
import { synchronize } from "../environment/sync.js";
import { installed } from "./copies.js";
import { putBack } from "./originals.js";
import { enableReplaced } from "./replaced.js";
import { writeAdoption, type AdoptedItem, type Adoption } from "./record.js";

/** Whether BarnDog has something installed right where an original goes back. */
function placeTaken({ original }: AdoptedItem, state: State) {
  return original.type === "entry"
    ? original.kind === "mcp" &&
        state.native.some(
          (entry) =>
            entry.kind === "mcp" &&
            entry.file === original.file &&
            entry.key === original.key,
        )
    : state.links.some((link) => link.target === original.path);
}

/**
 * Removes BarnDog's copies of `items`, syncs so its installations go and no
 * workspace asset takes an original's place, and puts the originals back. Safe
 * to run again: each step checks what is still to do.
 */
export async function restore(
  record: Adoption,
  items: AdoptedItem[],
  runtime: RuntimeContext,
  /**
   * What becomes of the workspace assets that want the same names: `enable`
   * undoes what this record disabled, so the next sync asks about the clash
   * again; `disable` leaves the names to the developer.
   */
  workspaceAssets: "enable" | "disable" = "enable",
) {
  const { home } = runtime;

  for (const copy of new Set(items.flatMap((item) => item.copy ?? []))) {
    await rm(copy, { recursive: true, force: true });
  }

  const reserved = items.flatMap(({ harness, kind, name }): ReservedName[] =>
    kind === "hook" ? [] : [{ harness, kind, name }],
  );

  const leaveToDeveloper: ForeignResolver = ({ kind, name }) =>
    Promise.resolve(
      reserved.some((own) => own.kind === kind && own.name === name)
        ? "skip-incoming"
        : undefined,
    );

  const state = await readState(home);
  if (items.some((item) => installed(item, state) || placeTaken(item, state))) {
    await synchronize(undefined, runtime, undefined, {
      prompt: false,
      reserved,
      resolveForeign:
        workspaceAssets === "disable" ? leaveToDeveloper : undefined,
    });
  }

  for (const item of items) {
    await putBack(item.harness, item.original, item.backup, runtime);
    item.undone = true;
  }

  if (workspaceAssets === "enable") {
    await enableReplaced(record, items, home);
  }

  record.status = record.items.every((item) => item.undone)
    ? "undone"
    : "applied";

  await writeAdoption(record, home);
}
