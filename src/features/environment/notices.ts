/**
 * What background syncs found that nobody was there to read. A session-start
 * sync runs detached, so it saves what became unavailable in `notices.json`,
 * and the next command in a terminal shows it once. The file is part of the
 * public surface: anything else running on this machine may read it too.
 */
import { z } from "zod";

import { barndogPaths } from "../../config/paths.js";
import type { RuntimeContext } from "../../runtime.js";
import { readJsonIfExists, writeAtomic } from "../../shared/files.js";
import {
  isUnavailable,
  namedAssetSchema,
  unavailableEventSchema,
  type NamedAsset,
  type SyncEvent,
  type UnavailableEvent,
} from "./events.js";

const noticeSchema = z.object({
  /** When the background sync found it. */
  at: z.string(),
  event: unavailableEventSchema,
});

const noticesSchema = z.object({
  version: z.literal(1),
  /** Not shown to anyone yet, oldest first. */
  pending: z.array(noticeSchema),
  /** Problems already shown that still exist, so they aren't announced again. */
  shown: z.array(z.string()),
  /** The last assets that were deleted, so `keep` can say why one is gone. */
  deleted: z.array(namedAssetSchema),
});

const MAX_DELETED = 50;

type Notices = z.infer<typeof noticesSchema>;

export type Notice = z.infer<typeof noticeSchema>;

/** Identifies one problem across syncs. */
function noticeKey(event: UnavailableEvent): string {
  switch (event.type) {
    case "deleted":
    case "lost-access":
      return `${event.type}:${event.asset.id}`;
    case "not-installed":
      return `${event.type}:${event.id}`;
    case "lost-set":
      return `${event.type}:${event.scope.type}/${event.scope.id}`;
  }
}

/** Whether sync already settled it, so later syncs no longer report it. */
const settled = (event: UnavailableEvent) =>
  event.type === "deleted" || (event.type === "not-installed" && event.deleted);

/** An unreadable file only loses notices, so it counts as none. */
async function readNotices(home: string): Promise<Notices> {
  const none: Notices = { version: 1, pending: [], shown: [], deleted: [] };

  try {
    return (
      (await readJsonIfExists(barndogPaths(home).notices, noticesSchema)) ??
      none
    );
  } catch {
    return none;
  }
}

/** Written only when something changes, so most machines never get the file. */
async function saveNotices(before: Notices, after: Notices, home: string) {
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    await writeAtomic(
      barndogPaths(home).notices,
      `${JSON.stringify(after, null, 2)}\n`,
    );
  }
}

/** The deletions already recorded, then new ones. */
const withDeleted = (before: Notices, found: readonly UnavailableEvent[]) => {
  const added = found.flatMap((event) =>
    event.type === "deleted" ? [event.asset] : [],
  );

  const ids = new Set(added.map(({ id }) => id));

  return [...before.deleted.filter(({ id }) => !ids.has(id)), ...added].slice(
    -MAX_DELETED,
  );
};

/** Assets a sync took off this machine because they were deleted. */
export const deletedAssets = async (home: string): Promise<NamedAsset[]> =>
  (await readNotices(home)).deleted;

/** Saves what a background sync found and nobody has seen, for the next command. */
export async function saveForLater(
  events: readonly SyncEvent[],
  runtime: RuntimeContext,
): Promise<void> {
  const { home } = runtime;
  const before = await readNotices(home);
  const found = events.filter(isUnavailable);
  const current = new Set(found.map(noticeKey));
  const shown = before.shown.filter((key) => current.has(key));

  // A problem that went away before anyone read about it is no news.
  const waiting = before.pending.filter(
    ({ event }) => settled(event) || current.has(noticeKey(event)),
  );

  const known = new Set([
    ...shown,
    ...waiting.map(({ event }) => noticeKey(event)),
  ]);

  const at = new Date().toISOString();
  const added = found
    .filter((event) => !known.has(noticeKey(event)))
    .map((event): Notice => ({ at, event }));

  await saveNotices(
    before,
    {
      version: 1,
      pending: [...waiting, ...added],
      shown,
      deleted: withDeleted(before, found),
    },
    home,
  );
}

/** Marks what a sync just printed as seen, so it isn't announced a second time. */
export async function markShown(
  events: readonly SyncEvent[],
  runtime: RuntimeContext,
): Promise<void> {
  const before = await readNotices(runtime.home);
  const found = events.filter(isUnavailable);
  const printed = new Set(found.map(noticeKey));

  await saveNotices(
    before,
    {
      version: 1,
      pending: before.pending.filter(
        ({ event }) => settled(event) && !printed.has(noticeKey(event)),
      ),
      shown: found.filter((event) => !settled(event)).map(noticeKey),
      deleted: withDeleted(before, found),
    },
    runtime.home,
  );
}

/** The notices waiting to be shown, which count as shown from now on. */
export async function takeNotices(runtime: RuntimeContext): Promise<Notice[]> {
  const before = await readNotices(runtime.home);
  const { pending } = before;

  await saveNotices(
    before,
    {
      ...before,
      pending: [],
      shown: [
        ...before.shown,
        ...pending
          .filter(({ event }) => !settled(event))
          .map(({ event }) => noticeKey(event)),
      ],
    },
    runtime.home,
  );

  return pending;
}
