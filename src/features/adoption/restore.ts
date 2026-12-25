import { rm } from "node:fs/promises";

import { readState, type State } from "../../config/state.js";
import type { RuntimeContext } from "../../runtime.js";
import type { ReservedName } from "../environment/foreign-names.js";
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
) {
  const { home } = runtime;

  for (const copy of new Set(items.map((item) => item.copy))) {
    await rm(copy, { recursive: true, force: true });
  }

  const state = await readState(home);
  if (items.some((item) => installed(item, state) || placeTaken(item, state))) {
    await synchronize(undefined, runtime, undefined, {
      prompt: false,
      reserved: items.flatMap(({ harness, kind, name }): ReservedName[] =>
        kind === "hook" ? [] : [{ harness, kind, name }],
      ),
    });
  }

  for (const item of items) {
    await putBack(item.harness, item.original, item.backup, runtime);
    item.undone = true;
  }

  await enableReplaced(record, items, home);

  record.status = record.items.every((item) => item.undone)
    ? "undone"
    : "applied";

  await writeAdoption(record, home);
}
