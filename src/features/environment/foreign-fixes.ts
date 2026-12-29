import { adapters } from "../../harnesses/registry.js";
import { assetKinds } from "../asset-kinds/index.js";
import type { ForeignEvent } from "./events.js";

/** Where a `foreign` event's asset goes on working, as a sentence; empty when nowhere. */
export const staysMessage = ({ keptIn }: ForeignEvent) =>
  keptIn.length
    ? `It stays in ${keptIn.map((harness) => adapters[harness].name).join(", ")}.`
    : "";

/** The commands that settle a `foreign` event. */
type ForeignFixes = {
  /** Installs BarnDog's copy under a free name; undefined when none is free. */
  rename?: string;
  /** Lets BarnDog take over the developer's own. */
  adopt: string;
};

export function foreignFixes(event: ForeignEvent): ForeignFixes {
  const { command } = assetKinds[event.kind];

  return {
    rename: event.rename
      ? `barndog ${command} rename ${event.name} --origin ${event.origin} --as ${event.rename}`
      : undefined,
    adopt: `barndog adopt --only ${event.keys.join(" ")}`,
  };
}
