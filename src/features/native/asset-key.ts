import type { Harness } from "../../harnesses/types.js";

/** How `barndog adopt --only` names an asset a coding tool has: `claude/mcp/github`. */
export const nativeAssetKey = (asset: {
  harness: Harness;
  kind: string;
  name: string;
}) => `${asset.harness}/${asset.kind}/${asset.name}`;
