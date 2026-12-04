import type { FileDiff } from "@barndog-ai/api-contract/collaboration";

import { safe } from "./format.js";

/** Mode changes are worth a mention; a new file having no old mode isn't. */
function executableNote(
  previous: boolean | null | undefined,
  next: boolean | null | undefined,
) {
  if (previous === next || next === null || next === undefined) {
    return "";
  }

  if (previous === null || previous === undefined) {
    return next ? "  executable" : "";
  }

  return `  executable: ${previous} → ${next}`;
}

/** One changed file's heading: what happened to it, its path and its mode. */
export function fileDiffHeading(diff: FileDiff): string {
  return `${diff.kind}  ${safe(diff.path)}${diff.binary ? " (binary)" : ""}${executableNote(diff.oldExecutable, diff.newExecutable)}`;
}

/** Each changed file's heading, then its patch; a binary file has none. */
export function renderFileDiffs(diffs: FileDiff[]): string[] {
  if (!diffs.length) {
    return ["No changes."];
  }

  return diffs.flatMap((diff) =>
    [fileDiffHeading(diff), safe(diff.patch)].filter(Boolean),
  );
}
