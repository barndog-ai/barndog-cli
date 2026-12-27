/** The names assets may have, as the CLI checks them. */
import { validAssetName, validMcpName } from "../../../src/shared/patterns";
import type { AssetKind } from "./labels";

/** What a name of this kind is made of, to show beside its field. */
export const nameRule = (kind: AssetKind) =>
  kind === "mcp"
    ? "Letters, numbers, underscores and hyphens."
    : "Lowercase letters, numbers and single hyphens.";

/** Why BarnDog wouldn't take this name, or null when it would. */
export function nameProblem(kind: AssetKind, name: string) {
  if (!name) {
    return "Enter a name.";
  }

  const valid = kind === "mcp" ? validMcpName(name) : validAssetName(name);
  if (valid) {
    return null;
  }

  return kind === "mcp"
    ? "Use letters, numbers, underscores and hyphens, at most 64 characters."
    : "Use lowercase letters, numbers and single hyphens, at most 64 characters.";
}
