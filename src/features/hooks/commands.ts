import type { HookManifest } from "@barndog-ai/api-contract";
import type { HookHarness } from "../../harnesses/types.js";

/** One coding tool's part of a Hook: its scripts, events and requirements. */
export type HookImplementation = NonNullable<
  HookManifest["implementations"][HookHarness]
>;

/** The commands an event runs, in the order `hooks test --handler` counts them. */
export function eventCommands({ events }: HookImplementation, event: string) {
  return (events[event] ?? []).flatMap((handler) =>
    "hooks" in handler ? handler.hooks : [handler],
  );
}
