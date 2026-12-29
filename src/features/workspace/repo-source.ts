import { fixSteps, gitAccessCommand, removeCommand } from "../../platform.js";
import type { RuntimeContext } from "../../runtime.js";
import {
  POSIX_MODE,
  HOURS_PER_DAY,
  MILLISECONDS_PER_MINUTE,
  MINUTES_PER_HOUR,
} from "../../shared/constants.js";

import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { GitWorkspace, LocalWorkspace } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import type { AssetReference } from "../asset-selection/types.js";
import { storePackage } from "./packages.js";
import type { WorkspaceSource, SourceOptions } from "./source.js";
import {
  loadWorkspace,
  type RepoAsset,
  type WorkspaceModel,
} from "./format.js";
import { git, GitError, gitReason, gitText } from "./git.js";
import {
  folderSnapshot,
  gitSnapshot,
  MissingGitObjectError,
  type Snapshot,
} from "./snapshot.js";
import { defined } from "../../shared/lookup.js";
import { z } from "zod";
import { readJsonIfExists, writeAtomic } from "../../shared/files.js";
import { barndogPaths } from "../../config/paths.js";

/** Display ages of at least two days in days. */
const AGE_IN_DAYS_THRESHOLD_HOURS = 48;

/** A workspace read from files; adds what cloud answers through other endpoints. */
export type RepoSource = WorkspaceSource & {
  model(): Promise<WorkspaceModel>;
  label: string;
};

function repoSource(
  backend: {
    cacheKey: string;
    workspaceId: string;
    label: string;
    open(): Promise<Snapshot>;
    notices(): readonly string[];
    localOnly?: boolean;
  },
  runtime: RuntimeContext,
): RepoSource {
  let loading: Promise<WorkspaceModel> | undefined;
  const model = () =>
    (loading ??= backend.open().then((snapshot) =>
      loadWorkspace(snapshot, backend.workspaceId, {
        localOnly: backend.localOnly ?? false,
      }),
    ));

  const find = async (reference: AssetReference): Promise<RepoAsset> => {
    const asset = (await model()).assets.find((a) => a.id === reference.id);
    if (!asset || asset.publishedVersion !== reference.publishedVersion) {
      throw new CliError("The catalog changed while syncing.", "barndog sync");
    }

    if (asset.invalid) {
      throw new CliError(`${asset.path} is invalid: ${asset.invalid}`);
    }

    return asset;
  };

  return {
    cacheKey: backend.cacheKey,
    journal: { workspaceId: backend.workspaceId },
    label: backend.label,
    model,
    catalog: async () => (await model()).catalog,
    invalidAssets: async () => (await model()).invalid,
    notices: () => backend.notices(),
    warnings: async () => {
      const { invalidKnowledge, problems } = await model();

      return [
        ...invalidKnowledge.map(
          (problem) =>
            `Knowledge file ${problem.path} was skipped: ${problem.reason}`,
        ),
        ...problems
          .filter((problem) => problem.badName)
          .map(
            (problem) =>
              `${problem.path} was skipped: ${problem.reason}. Rename it to deliver it.`,
          ),
      ];
    },
    packageFolder: async (kind, reference) => {
      const asset = await find(reference);

      return storePackage(
        kind,
        {
          id: asset.id,
          name: asset.name,
          revision: asset.publishedVersion,
        },
        { key: backend.cacheKey, runtime },
        () => Promise.resolve(asset.entries),
      );
    },
    mcpDefinition: async (reference) =>
      defined(
        (await find(reference)).definition,
        `${reference.name} has no MCP definition`,
      ),
  };
}

/**
 * The local folder workspace (`~/.barndog/workspace` by default) as a workspace
 * source. Reads the folder directly; nothing is fetched.
 */
export function localRepoSource(
  workspace: LocalWorkspace,
  runtime: RuntimeContext,
): RepoSource {
  return repoSource(
    {
      cacheKey: join("local", workspace.workspaceId),
      workspaceId: workspace.workspaceId,
      label: workspace.path,
      open: () => folderSnapshot(workspace.path, runtime),
      notices: () => [],
      localOnly: true,
    },
    runtime,
  );
}

/** Background refresh policy: check at most every five minutes (milliseconds). */
const AUTO_FETCH_INTERVAL_MS = 300000;

const fetchStateSchema = z.looseObject({
  /** The branch tip this machine last read. */
  accepted: z.string().optional(),
  fetchedAt: z.string().optional(),
});

type FetchState = z.infer<typeof fetchStateSchema>;

/**
 * The commit this machine last accepted from the Git host and when it fetched;
 * empty before the first fetch.
 */
export async function readFetchState(
  workspaceId: string,
  runtime: RuntimeContext,
): Promise<FetchState> {
  const { home } = runtime;

  return (
    (await readJsonIfExists(
      barndogPaths(home).fetchState(workspaceId),
      fetchStateSchema,
    )) ?? {}
  );
}

async function writeFetchState(
  workspaceId: string,
  runtime: RuntimeContext,
  state: FetchState,
) {
  const { home } = runtime;

  await writeAtomic(
    barndogPaths(home).fetchState(workspaceId),
    JSON.stringify(state),
  );
}

/** Creates or repairs the bare clone; nothing is ever checked out of it. */
export async function ensureBareClone(
  repo: string,
  url: string,
  runtime: RuntimeContext,
) {
  await mkdir(repo, { recursive: true, mode: POSIX_MODE.privateDirectory });
  await git(["init", "--quiet", "--bare", "."], runtime, { repo });
  await git(["config", "remote.origin.url", url], runtime, { repo });
}

/**
 * Fetches one branch into the bare clone's tracking ref, without tags.
 * Credential prompts stay off unless `allowPrompt`, so a missing login fails
 * instead of hanging.
 */
export const fetchBranch = (
  repo: string,
  branch: string,
  runtime: RuntimeContext,
  { allowPrompt = false }: { allowPrompt?: boolean } = {},
) =>
  git(
    [
      "fetch",
      "--quiet",
      "--prune",
      "--no-tags",
      "origin",
      `+refs/heads/${branch}:refs/remotes/origin/${branch}`,
    ],
    runtime,
    { repo, allowPrompt },
  );

/** The ref the bare clone keeps a fetched branch in. */
export function trackingRef(branch: string) {
  return `refs/remotes/origin/${branch}`;
}

const age = (fetchedAt: string | undefined) => {
  if (!fetchedAt) {
    return "an unknown time";
  }

  const minutes = Math.round(
    (Date.now() - Date.parse(fetchedAt)) / MILLISECONDS_PER_MINUTE,
  );

  if (minutes < 1) {
    return "less than a minute";
  }

  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  const hours = Math.round(minutes / MINUTES_PER_HOUR);

  return hours < AGE_IN_DAYS_THRESHOLD_HOURS
    ? `${hours} hour${hours === 1 ? "" : "s"}`
    : `${Math.round(hours / HOURS_PER_DAY)} days`;
};

/** The commit to read a workspace at, and why it may not be the latest. */
type Refreshed = { commit: string; notice?: string };

/** Fetches the branch and accepts its tip, or falls back to the commit accepted last. */
async function refresh(
  workspace: GitWorkspace,
  runtime: RuntimeContext,
): Promise<Refreshed> {
  const repo = barndogPaths(runtime.home).bareClone(workspace.workspaceId);
  const state = await readFetchState(workspace.workspaceId, runtime);

  await ensureBareClone(repo, workspace.url, runtime);
  try {
    await fetchBranch(repo, workspace.branch, runtime);
  } catch (error) {
    if (!(error instanceof GitError)) {
      throw error;
    }

    if (!state.accepted) {
      throw new CliError(
        `Can't fetch ${workspace.url}: ${gitReason(error.stderr)}. Make sure you can clone it on this machine; BarnDog manages it from there.`,
        gitAccessCommand(workspace.url, runtime.platform),
        { cause: error },
      );
    }

    return {
      commit: state.accepted,
      notice: `Can't reach ${workspace.url}, so this uses what was fetched ${age(state.fetchedAt)} ago.`,
    };
  }

  const tip = await gitText(
    ["rev-parse", "--verify", trackingRef(workspace.branch)],
    runtime,
    { repo },
  );

  await writeFetchState(workspace.workspaceId, runtime, {
    accepted: tip,
    fetchedAt: new Date().toISOString(),
  });

  return { commit: tip };
}

/** The refresh this process is running for each bare clone. */
const underway = new Map<string, Promise<Refreshed>>();

/**
 * Refreshes a clone after any refresh of it that is under way. Two at once
 * collide on Git's own locks, and the one that loses can't tell that from a
 * host it can't reach. `barndog ui` reads a workspace several times at once.
 */
function refreshInTurn(repo: string, start: () => Promise<Refreshed>) {
  const before = underway.get(repo);
  const turn = before ? before.then(start, start) : start();
  const finish = () => {
    if (underway.get(repo) === turn) {
      underway.delete(repo);
    }
  };

  underway.set(repo, turn);
  void turn.then(finish, finish);

  return turn;
}

/**
 * Reads a Git workspace, fetching by default. Auto refresh reuses a successful
 * fetch for five minutes, or the one under way; none uses only the accepted
 * commit. A failed branch fetch falls back to that commit when available and
 * adds a notice.
 */
export function gitRepoSource(
  workspace: GitWorkspace,
  runtime: RuntimeContext,
  options: SourceOptions = {},
): RepoSource {
  const { home } = runtime;

  const repo = barndogPaths(home).bareClone(workspace.workspaceId);
  const notices: string[] = [];

  async function currentCommit() {
    const state = await readFetchState(workspace.workspaceId, runtime);
    const policy = options.refresh ?? "always";
    const recent =
      state.fetchedAt &&
      Date.now() - Date.parse(state.fetchedAt) < AUTO_FETCH_INTERVAL_MS;

    if (policy === "none" || (policy === "auto" && recent && state.accepted)) {
      if (!state.accepted) {
        throw new CliError(
          "This Git workspace hasn't been fetched yet.",
          "barndog sync",
        );
      }

      return state.accepted;
    }

    const shared = policy === "auto" ? underway.get(repo) : undefined;
    const { commit, notice } = await (shared ??
      refreshInTurn(repo, () => refresh(workspace, runtime)));

    if (notice) {
      notices.push(notice);
    }

    return commit;
  }

  return repoSource(
    {
      cacheKey: join(
        "git",
        createHash("sha256").update(workspace.workspaceId).digest("hex"),
      ),
      workspaceId: workspace.workspaceId,
      label: workspace.url,
      open: async () =>
        bareCloneSnapshot(workspace, await currentCommit(), runtime),
      notices: () => notices,
    },
    runtime,
  );
}

/**
 * The files of `commit` in BarnDog's bare clone of `workspace`. An object
 * missing from the clone means it's damaged; deleting it is safe, because the
 * next sync clones and fetches it again.
 */
export async function bareCloneSnapshot(
  workspace: GitWorkspace,
  commit: string,
  runtime: RuntimeContext,
): Promise<Snapshot> {
  const repo = barndogPaths(runtime.home).bareClone(workspace.workspaceId);
  const snapshot = await gitSnapshot(repo, commit, runtime);

  return {
    entries: snapshot.entries,
    readBlobs: (hashes) =>
      snapshot.readBlobs(hashes).catch((error: unknown) => {
        if (!(error instanceof MissingGitObjectError)) {
          throw error;
        }

        throw new CliError(
          `BarnDog's copy of ${workspace.url} is damaged: it's missing a file the workspace lists.`,
          "Delete BarnDog's copy, then sync to fetch it again.",
          {
            cause: error,
            command: fixSteps(
              [removeCommand(repo, runtime.platform), "barndog sync"],
              runtime.platform,
            ),
          },
        );
      }),
  };
}

/**
 * Records an accepted workspace commit and fetch timestamp after setup or
 * publication. Auto-refresh readers can reuse it without another fetch.
 */
export async function recordFetch(
  workspace: GitWorkspace,
  commit: string,
  runtime: RuntimeContext,
) {
  await writeFetchState(workspace.workspaceId, runtime, {
    accepted: commit,
    fetchedAt: new Date().toISOString(),
  });
}

export const acceptedCommit = async (
  workspaceId: string,
  runtime: RuntimeContext,
) => {
  return (await readFetchState(workspaceId, runtime)).accepted;
};
