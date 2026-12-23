import type { AssetKind } from "../../config/selection.js";
import type { Harness } from "../../harnesses/types.js";

/** How `barndog adopt --only` names an asset a coding tool has: `claude/mcp/github`. */
export const nativeAssetKey = (asset: {
  harness: Harness;
  kind: AssetKind;
  name: string;
}) => `${asset.harness}/${asset.kind}/${asset.name}`;
