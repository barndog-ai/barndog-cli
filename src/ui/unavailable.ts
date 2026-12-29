/** Assets and sets the workspace no longer offers, and the ways to settle each. */
import {
  unavailableChoices,
  unavailableMessage,
  type Choice,
  type UnavailableEvent,
} from "../features/environment/events.js";
import type { Notice } from "../features/environment/notices.js";
import { bold, dim, warn } from "./format.js";

/** One aligned line per choice: what it does, then its command. */
export function choiceLines(choices: readonly Choice[], indent: string) {
  const width = Math.max(0, ...choices.map(({ label }) => label.length));

  return choices.map(
    ({ label, command }) =>
      `${indent}${dim(`${label}:`.padEnd(width + 1))} ${bold(command)}`,
  );
}

export const unavailableLines = (
  event: UnavailableEvent,
  options: { preview?: boolean } = {},
): string[] => [
  "",
  `${warn("!")} ${unavailableMessage(event, options)}`,
  ...choiceLines(unavailableChoices(event), "  "),
];

/** What background syncs found, shown after the next command in a terminal. */
export const renderNotices = (notices: readonly Notice[]): string[] =>
  notices.length
    ? [
        "",
        dim("While BarnDog synced in the background:"),
        ...notices.flatMap(({ event }) => unavailableLines(event)),
      ]
    : [];
