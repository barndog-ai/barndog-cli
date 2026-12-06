/**
 * What the working-copy commands print: `status` inside a working copy,
 * `create`, `pull`, `push` and `resolve`.
 */
import type { GitConnection } from "@barndog-ai/api-contract";

import type {
  ConflictResolution,
  CreatedPackage,
  PackageChange,
  PulledPackage,
  PushResult,
  UpdatedWorkingCopy,
  WorkingCopyStatus,
} from "../features/collaboration/results.js";
import type { GitPull } from "../features/github/pulls.js";
import { SHORT_COMMIT_LENGTH } from "../shared/constants.js";
import { renderChange } from "./changes.js";
import { fileDiffHeading } from "./file-diffs.js";
import { bold, safe } from "./format.js";
import { primary } from "./theme.js";

/** A short commit hash, else `v<version>`, else nothing. */
function baseLabel(
  commit: string | undefined,
  version: number | null | undefined,
) {
  if (commit) {
    return commit.slice(0, SHORT_COMMIT_LENGTH);
  }

  return version ? `v${version}` : undefined;
}

/** The folder, the version it starts from, and any conflicts left to resolve. */
function workingCopyLines(
  root: string,
  base: string | undefined,
  conflicts: string[] = [],
): string[] {
  return [
    `Working copy: ${safe(root)}`,
    ...(base ? [`Base: ${base}`] : []),
    ...conflicts.map(
      (path) => `Conflict: ${safe(path)}; edit and run barndog resolve <path>.`,
    ),
  ];
}

export function renderCreatedPackage(created: CreatedPackage): string[] {
  return workingCopyLines(created.root, undefined);
}

export function renderPulledPackage(pulled: PulledPackage): string[] {
  const base =
    "commit" in pulled
      ? baseLabel(pulled.commit, undefined)
      : baseLabel(undefined, pulled.version);

  return workingCopyLines(pulled.root, base);
}

export function renderUpdatedWorkingCopy(
  updated: UpdatedWorkingCopy,
): string[] {
  const commit = "commit" in updated ? updated.commit : undefined;

  return workingCopyLines(
    updated.root,
    baseLabel(commit, updated.baseVersion),
    updated.conflicts,
  );
}

/**
 * A working copy's base, review and conflicts, then one heading per changed
 * file; `barndog diff` prints the patches.
 */
export function renderWorkingCopyStatus(status: WorkingCopyStatus): string[] {
  const baseCommit = "baseCommit" in status ? status.baseCommit : undefined;
  const review = "review" in status ? status.review : null;
  const pull = status.external?.pull;

  return [
    primary(`${safe(status.name)}  ${safe(status.root)}`),
    `Base: ${baseLabel(baseCommit, status.baseVersion) ?? "new package"}`,
    ...(review
      ? [
          `Review branch: ${safe(review.branch)}${review.url ? `  ${safe(review.url)}` : ""}`,
        ]
      : []),
    ...(status.proposal
      ? [
          `Suggested Change: ${status.proposal.id}  revision ${status.proposal.revision}`,
        ]
      : []),
    ...(pull ? [`GitHub PR #${pull.number}  ${pull.head}`] : []),
    ...(status.pending
      ? ["Submission awaiting confirmation; retry barndog push."]
      : []),
    ...status.conflicts.map((path) => `Conflict: ${safe(path)}`),
    ...(status.changes.length
      ? status.changes.map(fileDiffHeading)
      : ["No changes."]),
  ];
}

function renderPull(pull: GitPull): string[] {
  return [
    primary(
      `Pull request #${pull.number}  ${safe(pull.title)}${pull.merged ? " (merged)" : ""}`,
    ),
    safe(pull.url),
  ];
}

function renderConnection(connection: GitConnection): string[] {
  return [
    primary(
      `Connected to ${safe(connection.owner)}/${safe(connection.repository)} · ${connection.status}`,
    ),
  ];
}

/** A Git review branch: published directly, or waiting on a pull request. */
function renderBranch(
  pushed: Extract<PushResult, { branch: string }>,
): string[] {
  if ("published" in pushed) {
    return [primary(`Pushed to ${safe(pushed.branch)}`), pushed.commit];
  }

  return [
    primary(`Pushed ${safe(pushed.branch)}`),
    pushed.url
      ? `${pushed.opened ? "Pull request" : "Open the pull request"}: ${safe(pushed.url)}`
      : "Open a pull request from this branch on your Git host.",
  ];
}

/**
 * Nothing new to send, a Git review branch, a GitHub pull request or
 * connection, or a Suggested Change.
 */
export function renderPushResult(pushed: PushResult): string[] {
  if ("unchanged" in pushed) {
    return ["Package unchanged."];
  }

  if ("branch" in pushed) {
    return renderBranch(pushed);
  }

  if ("number" in pushed) {
    return renderPull(pushed);
  }

  if ("repository" in pushed) {
    return renderConnection(pushed);
  }

  return renderChange(pushed satisfies PackageChange);
}

export function renderConflictResolution(
  resolution: ConflictResolution,
): string[] {
  return [
    `Resolved: ${safe(resolution.resolved)}`,
    ...(resolution.remaining.length
      ? resolution.remaining.map((path) => `Still conflicted: ${safe(path)}`)
      : [`No conflicts left; run ${bold("barndog push")}.`]),
  ];
}
