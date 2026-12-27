/**
 * The page asks for several things at once, and most of them take the machine's
 * sync lock, which refuses a second holder instead of making it wait. Here they
 * wait for each other, so the page never fails because of its own requests. A
 * sync that another process runs is still refused, as for any command.
 */
import type { RouteName } from "./api.js";

/** Routes that never take the sync lock, so a long sync doesn't hold them up. */
const withoutLock: ReadonlySet<RouteName> = new Set([
  "state",
  "account",
  "showPackage",
  "showMcp",
  "scanNative",
  "listAdoptions",
  "listRestorable",
  "mcpValues",
  "adaptHook",
  "testHook",
  "knowledgeList",
  "knowledgeGet",
  "previewAdd",
  "checkImports",
]);

/** Runs one request's work: at once, or after the ones before it that take the lock. */
export type Turns = <T>(name: RouteName, run: () => Promise<T>) => Promise<T>;

/** The turns of one server; each keeps its own line. */
export function takeTurns(): Turns {
  let last: Promise<unknown> = Promise.resolve();

  return (name, run) => {
    if (withoutLock.has(name)) {
      return run();
    }

    const result = last.then(run);
    // Whoever asked handles the failure; the next in line runs either way.
    last = result.catch(() => undefined);

    return result;
  };
}
