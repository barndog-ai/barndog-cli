/**
 * Whether a newer BarnDog CLI is published. The answer comes from the public
 * npm registry, whichever workspace or server the developer uses, and is
 * cached in `~/.barndog/update-check.json`, so a command only reads a file;
 * a detached process (`entry/update-check.ts`) refreshes it at most once a day.
 *
 * `breakingChanges` in package.json lists what each release broke. A published
 * version's list comes from the registry, so the notice can warn before the
 * update; this version's own list is shown once after it, which also reaches
 * people coming from a CLI that couldn't warn (0.2.4 and earlier).
 */
import { stat } from "node:fs/promises";

import semver from "semver";
import { z } from "zod";

import { barndogPaths } from "../../config/paths.js";
import type { RuntimeContext } from "../../runtime.js";
import {
  HOURS_PER_DAY,
  MILLISECONDS_PER_MINUTE,
  MINUTES_PER_HOUR,
} from "../../shared/constants.js";
import { ifExists, readJsonIfExists, writeAtomic } from "../../shared/files.js";

/** The package's dist-tags, from the npm registry API. */
const DIST_TAGS_URL = "https://registry.npmjs.org/-/package/barndog/dist-tags";

/** One published version's package.json, from the npm registry API. */
const manifestUrl = (version: string) =>
  `https://registry.npmjs.org/barndog/${encodeURIComponent(version)}`;

/** Once a day is often enough to hear about a release. */
const CHECK_INTERVAL_MS =
  HOURS_PER_DAY * MINUTES_PER_HOUR * MILLISECONDS_PER_MINUTE;

/** The background check gives up rather than linger. */
const REQUEST_TIMEOUT_MS = 5000;

/**
 * Variables that turn the check off. `NO_UPDATE_NOTIFIER` is the one the
 * `update-notifier` package made common across npm CLIs.
 */
const OPT_OUT_VARIABLES = ["BARNDOG_NO_UPDATE_CHECK", "NO_UPDATE_NOTIFIER"];

const distTagsSchema = z.object({
  latest: z.string(),
  next: z.string().optional(),
});

/** The `breakingChanges` field of package.json: what each release that broke something changed. */
export const breakingChangesSchema = z.array(
  z.object({ version: z.string(), changes: z.array(z.string()) }),
);

export type BreakingChanges = z.infer<typeof breakingChangesSchema>;

const manifestSchema = z.object({
  breakingChanges: breakingChangesSchema.optional(),
});

const cacheSchema = z.object({
  checkedAt: z.string(),
  /** The CLI that last ran here; CLIs up to 0.2.4 didn't record it. */
  lastRun: z.string().optional(),
  /** What `latest` and `next` list as breaking, each release's own and earlier ones. */
  breakingChanges: breakingChangesSchema.optional(),
  /** Absent until the registry has answered once. */
  latest: z.string().optional(),
  next: z.string().optional(),
});

type UpdateCache = z.infer<typeof cacheSchema>;

/** A published version newer than the one running, and the dist-tag to install. */
export type AvailableUpdate = {
  current: string;
  version: string;
  /** `next` only for someone already on a prerelease. */
  tag: "latest" | "next";
  /** What stops working as before, across every release the update covers. */
  breaking: string[];
};

/** What a command does about updates once it has finished. */
export type UpdateCheck = {
  /** A newer version to tell the developer about. */
  update?: AvailableUpdate;
  /** Whether the cached answer is old enough to ask the registry again. */
  due: boolean;
  /** What broke since the version that last ran here, said once after updating. */
  changedSince: string[];
};

/** A missing or unreadable cache counts as never checked. */
async function readCache(home: string): Promise<UpdateCache | undefined> {
  try {
    return (
      (await readJsonIfExists(barndogPaths(home).updateCheck, cacheSchema)) ??
      undefined
    );
  } catch {
    return undefined;
  }
}

/** A version without its prerelease suffix: `0.3.0-rc.1` already has what 0.3.0 breaks. */
const releaseOf = (version: string) =>
  semver.coerce(version)?.version ?? "0.0.0";

/** What the releases after `from`, up to and including `to`, broke. */
function breakingBetween(
  changes: BreakingChanges | undefined,
  from: string,
  to: string,
): string[] {
  return (changes ?? [])
    .filter(
      ({ version }) =>
        semver.valid(version) &&
        semver.gt(version, releaseOf(from)) &&
        semver.lte(version, releaseOf(to)),
    )
    .sort((a, b) => semver.compare(a.version, b.version))
    .flatMap((release) => release.changes);
}

/**
 * What the published versions list as breaking. Every release repeats the
 * earlier ones, so the newest version's list is enough.
 */
async function publishedBreakingChanges(
  tags: z.infer<typeof distTagsSchema>,
  fetchJson: typeof fetch,
): Promise<BreakingChanges | undefined> {
  const [newest] = [tags.latest, tags.next]
    .filter(
      (version) => version !== undefined && semver.valid(version) !== null,
    )
    .sort((a, b) => semver.rcompare(a ?? "", b ?? ""));

  if (!newest) {
    return undefined;
  }

  const response = await fetchJson(manifestUrl(newest), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  return response.ok
    ? manifestSchema.parse(await response.json()).breakingChanges
    : undefined;
}

/**
 * Asks the registry for the published versions and caches them. A failure is
 * cached as a check that keeps the earlier answer, so an offline machine
 * still waits a day before trying again.
 */
export async function refreshUpdateCheck(
  runtime: RuntimeContext,
  fetchTags: typeof fetch = fetch,
): Promise<void> {
  const previous = await readCache(runtime.home);

  let tags: z.infer<typeof distTagsSchema> | undefined;
  let breakingChanges = previous?.breakingChanges;
  try {
    const response = await fetchTags(DIST_TAGS_URL, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    tags = response.ok
      ? distTagsSchema.parse(await response.json())
      : undefined;
  } catch {
    tags = undefined;
  }

  // On its own, so a failure here still reports the new version.
  try {
    breakingChanges =
      (tags && (await publishedBreakingChanges(tags, fetchTags))) ??
      breakingChanges;
  } catch {
    // The earlier list stays until the next check.
  }

  const cache: UpdateCache = {
    // Read again: the command that started this check may have just written it.
    lastRun: (await readCache(runtime.home))?.lastRun,
    checkedAt: new Date().toISOString(),
    breakingChanges,
    latest: tags ? tags.latest : previous?.latest,
    next: tags ? tags.next : previous?.next,
  };

  await writeAtomic(
    barndogPaths(runtime.home).updateCheck,
    `${JSON.stringify(cache)}\n`,
  );
}

/**
 * The newest cached version above `current`. Someone on a prerelease also
 * hears about newer prereleases; everyone else only about `latest`.
 */
function newestAbove(
  current: string,
  cache: UpdateCache,
): AvailableUpdate | undefined {
  if (!semver.valid(current)) {
    return undefined;
  }

  const candidates: Omit<AvailableUpdate, "breaking">[] = [];
  if (cache.latest && semver.valid(cache.latest)) {
    candidates.push({ current, version: cache.latest, tag: "latest" });
  }

  if (cache.next && semver.valid(cache.next) && semver.prerelease(current)) {
    candidates.push({ current, version: cache.next, tag: "next" });
  }

  const [newest] = candidates
    .filter((candidate) => semver.gt(candidate.version, current))
    .sort((a, b) => semver.rcompare(a.version, b.version));

  return (
    newest && {
      ...newest,
      breaking: breakingBetween(cache.breakingChanges, current, newest.version),
    }
  );
}

/**
 * Records that `current` ran here, so what a later version breaks is said once.
 * Until the registry has been asked, the check stays due.
 */
export async function recordRun(
  current: string,
  runtime: RuntimeContext,
): Promise<void> {
  const cache = await readCache(runtime.home);
  if (cache?.lastRun === current) {
    return;
  }

  await writeAtomic(
    barndogPaths(runtime.home).updateCheck,
    `${JSON.stringify({ checkedAt: new Date(0).toISOString(), ...cache, lastRun: current })}\n`,
  );
}

/**
 * What to do about updates after a command, from the cache alone. Undefined
 * when the check is off: by an opt-out variable, in CI, or while BarnDog isn't
 * set up (before `init`, after `uninstall`), so it never creates `~/.barndog/`.
 */
export async function updateCheck(
  current: string,
  runtime: RuntimeContext,
  ownChanges: BreakingChanges = [],
): Promise<UpdateCheck | undefined> {
  const { env, home } = runtime;
  if (env.CI || OPT_OUT_VARIABLES.some((name) => env[name]?.trim())) {
    return undefined;
  }

  if (!(await ifExists(stat(barndogPaths(home).settings)))) {
    return undefined;
  }

  const cache = await readCache(home);

  return {
    update: cache && newestAbove(current, cache),
    // Without a cache this is a new machine, with nothing to have broken.
    changedSince: cache
      ? breakingBetween(ownChanges, cache.lastRun ?? "0.0.0", current)
      : [],
    due:
      !cache || !(Date.now() - Date.parse(cache.checkedAt) < CHECK_INTERVAL_MS),
  };
}
