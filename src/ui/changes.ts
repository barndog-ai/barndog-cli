/**
 * Suggested Changes and published versions, as `<kind> changes …`,
 * `<kind> versions` and `<kind> show --files` print them.
 */
import { textContent } from "@barndog-ai/api-contract/collaboration";

import type {
  ChangeDetails,
  PackageChange,
  PackageVersion,
  VersionFiles,
} from "../features/collaboration/results.js";
import type { Files } from "../features/collaboration/workspace-store.js";
import { safe } from "./format.js";
import { primary } from "./theme.js";

/** Each file's path, then its text, or a note that it is binary. */
function renderFiles(files: Files): string[] {
  return files.flatMap((file) => {
    const text = textContent(Buffer.from(file.content, "base64"));

    return [
      primary(`${safe(file.path)}${file.executable ? " (executable)" : ""}`),
      text === null ? "Binary file" : safe(text),
    ];
  });
}

export function renderVersionFiles(version: VersionFiles): string[] {
  return renderFiles(version.files);
}

export function renderVersions(versions: PackageVersion[]): string[] {
  if (!versions.length) {
    return ["No published versions."];
  }

  return versions.map(
    (version) =>
      `v${version.number}  ${safe(version.commit)}\n  ${safe(version.description)}  published by ${safe(version.publisherName ?? version.publishedBy)}`,
  );
}

export function renderChanges(changes: PackageChange[]): string[] {
  if (!changes.length) {
    return ["No Suggested Changes."];
  }

  return changes.map(
    (change) =>
      `${safe(change.name)}  ${change.status}  revision ${change.revision}\n  ${change.id}  ${safe(change.title)}`,
  );
}

/** A Suggested Change's heading: published or still suggested, its title and revision. */
export function renderChange(change: PackageChange): string[] {
  return [
    primary(
      `${change.status === "merged" ? "Published" : "Suggested Change"}  ${change.id}`,
    ),
    safe(
      `${change.title}  ·  ${change.status}  ·  revision ${change.revision}`,
    ),
  ];
}

function discussionHeading(thread: ChangeDetails["threads"][number]): string {
  const where = thread.path
    ? `  ${safe(thread.path)}:${thread.startLine}-${thread.endLine} (${thread.side})`
    : "";

  return `\nDiscussion ${thread.id}  revision ${thread.revision}${thread.outdated ? " (outdated)" : ""}${thread.resolved ? " (resolved)" : ""}${where}`;
}

/** The heading, then the author, base, reviews, discussions and files. */
export function renderChangeDetails(details: ChangeDetails): string[] {
  const person = (id: string) => safe(details.names[id] ?? id);
  const base = details.baseVersionNumber
    ? `v${details.baseVersionNumber}`
    : (details.baseVersionId ?? "new package");

  const rows = [
    ...renderChange(details),
    `Author: ${person(details.authorId)}`,
    `Base: ${base}`,
  ];

  for (const review of details.reviews) {
    rows.push(
      `Review: ${review.decision}  revision ${review.revision}  ${person(review.developerId)}`,
    );
  }

  for (const thread of details.threads) {
    rows.push(discussionHeading(thread));

    for (const comment of thread.comments) {
      rows.push(`  ${person(comment.authorId)}: ${safe(comment.body)}`);
    }

    if (thread.replacement !== null) {
      rows.push("  Suggested replacement:", safe(thread.replacement));
    }
  }

  return [...rows, "", ...renderFiles(details.files)];
}
