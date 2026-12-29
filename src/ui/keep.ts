import type { KeepResult } from "../features/migration/keep.js";
import type { RuntimeContext } from "../runtime.js";
import { bold, dim, json, ok } from "./format.js";
import { displayPath, renderSyncOutput } from "./output.js";

/** What `keep` made local, then the sync that put the copies in place. */
export function writeKept(
  context: {
    write: (message: string) => void;
    runtime: RuntimeContext;
    mode: { json: boolean };
  },
  result: KeepResult,
) {
  if (context.mode.json) {
    context.write(json(result));

    return;
  }

  for (const line of renderSyncOutput(result.events, context.runtime)) {
    context.write(line);
  }

  for (const { name, path } of result.kept) {
    context.write(
      `${ok("✔")} ${bold(name)} is yours now. ${dim(displayPath(path, context.runtime))}`,
    );
  }
}
