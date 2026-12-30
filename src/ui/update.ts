/** The notices printed after a command about newer and just-installed BarnDog CLIs. */
import type { AvailableUpdate } from "../features/update-check/index.js";
import { bold, clean, codeWords, dim, warn } from "./format.js";

/** The published version's list comes from the registry, so it's cleaned like any remote text. */
const bullets = (changes: readonly string[]) =>
  changes.map((change) => `  - ${codeWords(clean(change))}`);

export function renderUpdateNotice(update: AvailableUpdate): string[] {
  const install = `npm install -g barndog@${update.tag}`;

  return [
    "",
    `A new BarnDog CLI is available: ${update.current} → ${bold(update.version)}`,
    ...(update.breaking.length
      ? [
          `${warn("!")} ${bold("This update has breaking changes:")}`,
          ...bullets(update.breaking),
        ]
      : []),
    // Sync brings the registrations in each tool in line with the new version.
    `${dim("Next:")} ${bold(install)}, then ${bold("barndog sync")}`,
  ];
}

/** Said once, by the first command after an update that broke something. */
export function renderChangedNotice(
  version: string,
  changes: readonly string[],
): string[] {
  return [
    "",
    `${warn("!")} ${bold(`BarnDog CLI ${version} has breaking changes:`)}`,
    ...bullets(changes),
  ];
}
