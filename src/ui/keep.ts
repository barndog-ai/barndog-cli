import type { SyncEvent } from "../features/environment/events.js";
import { isUnavailable } from "../features/environment/events.js";
import type { KeepResult } from "../features/migration/keep.js";
import type { RuntimeContext } from "../runtime.js";
import { bold, dim, json, ok } from "./format.js";
import { displayPath, renderSyncOutput } from "./output.js";

/**
 * What the sync did besides swapping the kept assets for their copies. What is
 * still no longer shared was reported before, and `doctor` keeps listing it.
 */
function otherEvents({ kept, events }: KeepResult): SyncEvent[] {
  const ids = new Set(kept.flatMap(({ id, replaces }) => [id, replaces]));
  const names = new Set(kept.map(({ kind, name }) => `${kind}/${name}`));

  return events.filter((event) => {
    if (isUnavailable(event)) {
      return event.type === "deleted";
    }

    if ("link" in event) {
      return event.type !== "unchanged" && !ids.has(event.link.id);
    }

    return (
      event.type !== "native" ||
      (event.action !== "unchanged" &&
        !names.has(`${event.kind}/${event.name}`))
    );
  });
}

/** What `keep` made local, after anything else its sync changed. */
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

  const others = otherEvents(result);
  if (others.length) {
    for (const line of renderSyncOutput(others, context.runtime)) {
      context.write(line);
    }
  }

  for (const { name, path } of result.kept) {
    context.write(
      `${ok("✔")} ${bold(name)} is yours now. ${dim(displayPath(path, context.runtime))}`,
    );
  }

  // Its folder moved, and an open session still runs it from the old one.
  if (result.kept.some(({ kind }) => kind === "hook")) {
    context.write(dim("Restart your coding tools to pick up the change."));
  }
}
