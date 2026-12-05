/**
 * What a sync did, in a sentence, and what it left for the person to do.
 * BarnDog's own registrations (session-start sync, knowledge index) are left
 * out of the counts, as the CLI's sync output leaves them out of its rows.
 */
import type { SyncEvent } from "./labels";

export type SyncSummary = {
  changed: { installed: number; updated: number; removed: number };
  clashes: Extract<SyncEvent, { type: "clash" }>[];
  unset: Extract<SyncEvent, { type: "unset-variable" }>[];
  invalid: Extract<SyncEvent, { type: "invalid" }>[];
  notices: string[];
  headline: string;
};

const internalKinds = new Set(["knowledge", "sync"]);

export function summarize(events: readonly SyncEvent[]): SyncSummary {
  const changed = { installed: 0, updated: 0, removed: 0 };
  // One asset lands in several tools; count it once per action.
  const seen = new Set<string>();
  const count = (action: string, key: string) => {
    if (action === "unchanged" || seen.has(`${action}:${key}`)) {
      return;
    }

    seen.add(`${action}:${key}`);
    if (
      action === "installed" ||
      action === "updated" ||
      action === "removed"
    ) {
      changed[action] += 1;
    }
  };

  for (const event of events) {
    if (event.type === "native" && !internalKinds.has(event.kind)) {
      count(event.action, `${event.kind}:${event.name}`);
    } else if (
      event.type === "installed" ||
      event.type === "updated" ||
      event.type === "removed"
    ) {
      count(event.type, `skill:${event.link.id}`);
    }
  }

  const parts = [
    changed.installed && `installed ${changed.installed}`,
    changed.updated && `updated ${changed.updated}`,
    changed.removed && `removed ${changed.removed}`,
  ].filter(Boolean);

  const headline = parts.length
    ? `${parts.join(", ").replace(/^./, (c) => c.toUpperCase())}.`
    : "Everything is up to date.";

  return {
    changed,
    clashes: events.flatMap((e) => (e.type === "clash" ? [e] : [])),
    unset: events.flatMap((e) => (e.type === "unset-variable" ? [e] : [])),
    invalid: events.flatMap((e) => (e.type === "invalid" ? [e] : [])),
    notices: events.flatMap((e) => (e.type === "notice" ? [e.message] : [])),
    headline,
  };
}
