import { localPath } from "../../platform.js";
import type { RuntimeContext } from "../../runtime.js";
import { synchronize } from "../environment/sync.js";
import { inputFile } from "../../shared/files.js";
import { z } from "zod";
import type { FileDiff } from "@barndog-ai/api-contract/collaboration";
import { packageApi } from "./api.js";
import type { PackageKind } from "../../config/selection.js";
import { downloadChange, selectPackage } from "./remote.js";
import { connection } from "../server/connection.js";
import { readSettings, type GitWorkspace } from "../../config/settings.js";
import type { SyncEvent } from "../environment/events.js";
import { CliError } from "../../errors.js";
import { developers } from "../discovery/index.js";
import { LOCAL_ORIGIN } from "../workspace/overlay.js";
import {
  createGitAsset,
  gitVersionDiff,
  gitVersionFiles,
  gitVersions,
  gitWorkingStatus,
  pullGitAsset,
  pushGitWorkingCopy,
  resolveGitConflict,
  updateGitWorkingCopy,
} from "./workspace-git.js";
import {
  NoWorkingCopyError,
  pullCloudPackage,
  createWorkspace,
  workspaceStatus,
  updateWorkspace,
  resolveConflict,
  pushWorkspace,
} from "./workspace.js";

import type {
  ChangeDetails,
  ConflictResolution,
  CreatedPackage,
  PackageVersion,
  PulledPackage,
  PushResult,
  UpdatedWorkingCopy,
  VersionFiles,
  WorkingCopyStatus,
} from "./results.js";
import { allPages } from "../server/pages.js";
import { changeAssetId, type PackageChange } from "./results.js";

/** Who an ID is, when the server will say; IDs still print if it won't. */
const developerNames = (
  runtime: RuntimeContext,
): Promise<Record<string, string>> => {
  return developers(undefined, runtime).then(
    (people) => Object.fromEntries(people.map((p) => [p.id, p.name])),
    () => ({}),
  );
};

/**
 * A text file's closing newline isn't part of the selected lines. With a known line
 * count it's kept when it really is content: a range that ends on an empty line.
 */
function selectedText(text: string, lines?: number) {
  if (!text.endsWith("\n")) {
    return text;
  }

  return lines === undefined || text.split("\n").length > lines
    ? text.slice(0, -1)
    : text;
}

/**
 * A published Skill or Hook, addressed as commands address it: name and origin
 * selector.
 */
export type PackageTarget = {
  kind: PackageKind;
  name: string;
  origin: string;
};

/**
 * An asset to pull or create, and the new folder to put it in (`./<name>` by
 * default).
 */
export type WorkingCopyTarget = PackageTarget & { directory?: string };

/**
 * What `push` sends. `name` and `origin` register a folder that isn't a working
 * copy yet; `publish` merges at once where the developer may publish directly.
 */
export type PushOptions = {
  /**
   * The kind the command expects (`skills push`, `hooks push`); root `push`
   * leaves it out and takes whatever the working copy or folder holds.
   */
  kind?: PackageKind;
  /** Only for a working copy that isn't published yet. */
  name?: string;
  origin?: string;
  publish?: boolean;
  /** Open a new proposal instead of revising the linked one. */
  new?: boolean;
  title?: string;
};

/**
 * A proposal at the revision the caller inspected; reviews and merges are
 * refused once a newer revision exists.
 */
export type ChangeRevision = {
  kind: PackageKind;
  id: string;
  revision: number;
};

/** A discussion thread on a proposal, at the revision the caller inspected. */
export type ThreadRevision = ChangeRevision & { thread: string };

export type ThreadResolution = ThreadRevision & { resolved: boolean };

/** A published version; the newest when `version` is left out. */
export type VersionTarget = PackageTarget & { version?: number };

export type VersionRange = PackageTarget & { from: number; to: number };

/** Which kind's proposals to list. */
export type ChangeListOptions = { kind: PackageKind };

export type ChangeTarget = { kind: PackageKind; id: string };

/** A proposal's diff at a revision (the newest by default), from `fromRevision` or its base. */
export type ChangeDiffTarget = ChangeTarget & {
  revision?: number;
  fromRevision?: number;
};

/**
 * A review's verdict as the CLI spells it; the server's API says
 * `request_changes`.
 */
export type ReviewDecision = "approve" | "request-changes";

/**
 * A comment on a proposal: a new general or inline discussion, or with
 * `thread`, a reply. `body` or `bodyFile` gives the text; `replacementFile` and
 * `expectedFile` turn an inline comment into a suggested replacement of lines
 * `startLine`–`endLine`.
 */
export type CommentOptions = ChangeRevision & {
  body?: string;
  bodyFile?: string;
  /** Reply to this discussion instead of starting one. */
  thread?: string;
  path?: string;
  side?: "old" | "new";
  startLine?: number;
  endLine?: number;
  /** Paths of text files, not the text itself. */
  replacementFile?: string;
  expectedFile?: string;
};

/** Outside a working copy, status and diff describe the machine-wide environment instead. */
export type EnvironmentStatus = { mode: "environment" };

/**
 * `diff` outside a working copy: what the next sync would change on this
 * machine.
 */
export type EnvironmentPreview = {
  mode: "environment-preview";
  events: SyncEvent[];
};

/**
 * Where review happens: pull requests on the Git host, nowhere for a local folder,
 * or the BarnDog API. A Cloud machine can keep a local folder too; only the
 * folder's own assets (`origin` "local") stay out of review.
 */
type Backend =
  | { type: "git"; workspace: GitWorkspace }
  | { type: "local"; path: string }
  | { type: "cloud" };

async function backend(
  runtime: RuntimeContext,
  origin?: string,
): Promise<Backend> {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (settings?.gitWorkspace) {
    return { type: "git", workspace: settings.gitWorkspace };
  }

  if (
    settings &&
    settings.localWorkspace &&
    (!settings.connection || origin === LOCAL_ORIGIN)
  ) {
    return { type: "local", path: settings.localWorkspace.path };
  }

  return { type: "cloud" };
}

const noLocalReview = (path: string) =>
  new CliError(
    `Local assets have no review step. Edit them directly in ${path}, then sync.`,
    "barndog sync",
  );

async function cloudConnection(runtime: RuntimeContext, origin?: string) {
  const where = await backend(runtime, origin);
  if (where.type === "git") {
    throw new CliError(
      "Reviews happen as pull requests on your Git host in a Git repo workspace.",
      "barndog status",
    );
  }

  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  return connection(runtime);
}

/**
 * `create` for a new Skill or Hook: a working copy from the kind's scaffold, in
 * Git or Cloud as the workspace is set up. Local workspaces have no review
 * step, so they are refused with a fix.
 */
export async function createPackage(
  target: WorkingCopyTarget,
  runtime: RuntimeContext,
): Promise<CreatedPackage> {
  const where = await backend(runtime, target.origin);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  if (where.type === "git") {
    return createGitAsset(
      where.workspace,
      { ...target, target: target.directory },
      runtime,
    );
  }

  return createWorkspace(
    { name: target.name, origin: target.origin, kind: target.kind },
    { target: target.directory, runtime },
  );
}

/**
 * `pull <name>`: a new working folder holding the published asset, in Git or
 * Cloud as the workspace is set up. Refused in a local workspace.
 */
export async function pullPackage(
  target: WorkingCopyTarget,
  runtime: RuntimeContext,
): Promise<PulledPackage> {
  const where = await backend(runtime, target.origin);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  if (where.type === "git") {
    return pullGitAsset(
      where.workspace,
      { ...target, target: target.directory },
      runtime,
    );
  }

  return pullCloudPackage(
    { name: target.name, origin: target.origin, kind: target.kind },
    { target: target.directory, runtime },
  );
}

/**
 * `pull` inside a working copy: merges what changed remotely into the folder.
 * Refused in a local workspace.
 */
export async function updateWorkingCopy(
  runtime: RuntimeContext,
): Promise<UpdatedWorkingCopy> {
  const where = await backend(runtime);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  return where.type === "git"
    ? updateGitWorkingCopy(runtime)
    : updateWorkspace(runtime);
}

/**
 * `status` inside a working copy; anywhere else, or in a local workspace, says
 * to describe the machine-wide environment instead.
 */
export async function workingStatus(
  runtime: RuntimeContext,
): Promise<WorkingCopyStatus | EnvironmentStatus> {
  const where = await backend(runtime);
  if (where.type === "local") {
    return { mode: "environment" };
  }

  try {
    return where.type === "git"
      ? await gitWorkingStatus(runtime)
      : await workspaceStatus(runtime);
  } catch (error) {
    if (!(error instanceof NoWorkingCopyError)) {
      throw error;
    }

    return { mode: "environment" };
  }
}

/**
 * Returns working-copy edits, or outside a working copy, planned sync events.
 * The dry-run path can still fetch and populate caches.
 */
export async function workingDiff(
  runtime: RuntimeContext,
): Promise<FileDiff[] | EnvironmentPreview> {
  const status = await workingStatus(runtime);
  if ("changes" in status) {
    return status.changes;
  }

  return {
    mode: "environment-preview",
    events: await synchronize(undefined, runtime, undefined, { dryRun: true }),
  };
}

/**
 * `push` inside a working copy, to a review branch or proposal as the workspace
 * is set up. Refused in a local workspace.
 */
export async function pushWorkingCopy(
  options: PushOptions,
  runtime: RuntimeContext,
): Promise<PushResult> {
  const where = await backend(runtime, options.origin);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  return where.type === "git"
    ? pushGitWorkingCopy(where.workspace, options, runtime)
    : pushWorkspace(options, runtime);
}

/**
 * `resolve <path>`: marks one conflicted file resolved once its markers are
 * gone. `path` is relative to `cwd`.
 */
export async function resolveFile(
  path: string,
  runtime: RuntimeContext,
): Promise<ConflictResolution> {
  const where = await backend(runtime);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  return where.type === "git"
    ? resolveGitConflict(path, runtime)
    : resolveConflict(path, runtime);
}

async function publishedPackage(
  target: PackageTarget,
  runtime: RuntimeContext,
) {
  const where = await backend(runtime, target.origin);
  if (where.type === "local") {
    throw noLocalReview(where.path);
  }

  if (where.type === "git") {
    return where;
  }

  const conn = await connection(runtime);

  return {
    type: "cloud" as const,
    api: packageApi(target.kind, conn, runtime),
    published: await selectPackage(
      { name: target.name, selector: target.origin, kind: target.kind },
      conn,
      runtime,
    ),
  };
}

/** Newest last. */
export async function packageVersions(
  target: PackageTarget,
  runtime: RuntimeContext,
): Promise<PackageVersion[]> {
  const where = await publishedPackage(target, runtime);
  if (where.type === "git") {
    return gitVersions(where.workspace, target, runtime);
  }

  const [rows, names] = await Promise.all([
    where.api.versions(where.published.id),
    developerNames(runtime),
  ]);

  return rows.map((row) => ({
    ...row,
    publisherName: names[row.publishedBy],
  }));
}

/**
 * A published version's files, base64-encoded; the newest when `version` is
 * left out.
 */
export async function versionFiles(
  target: VersionTarget,
  runtime: RuntimeContext,
): Promise<VersionFiles> {
  const where = await publishedPackage(target, runtime);
  if (where.type === "git") {
    return gitVersionFiles(where.workspace, target, runtime);
  }

  return where.api.content(
    where.published.id,
    target.version ?? where.published.version.number,
  );
}

export async function diffVersions(
  target: VersionRange,
  runtime: RuntimeContext,
): Promise<FileDiff[]> {
  const where = await publishedPackage(target, runtime);
  if (where.type === "git") {
    return gitVersionDiff(where.workspace, target, runtime);
  }

  return where.api.diff(where.published.id, {
    from: target.from,
    to: target.to,
  });
}

/**
 * Every proposal the developer can see, following the server's pages. Cloud
 * only: a Git workspace reviews in pull requests on its host.
 */
export async function listChanges(
  { kind }: ChangeListOptions,
  runtime: RuntimeContext,
): Promise<PackageChange[]> {
  const api = packageApi(kind, await cloudConnection(runtime), runtime);

  return allPages((cursor) => api.changes(cursor));
}

/**
 * A proposal with its files (base64-encoded), its base version number and
 * developer names by ID. Cloud only.
 */
export async function showChange(
  target: ChangeTarget,
  runtime: RuntimeContext,
): Promise<ChangeDetails> {
  const conn = await cloudConnection(runtime);
  const id = z.uuid().parse(target.id);
  const { kind } = target;
  const api = packageApi(kind, conn, runtime);
  const change = await api.change(id);
  const [files, names, versions] = await Promise.all([
    downloadChange(
      { id, revision: change.revision, commit: change.commit },
      conn,
      { runtime, kind },
    ),
    developerNames(runtime),
    // The base number is a nicety; show the change without it if this fails.
    change.baseVersionId
      ? api.versions(changeAssetId(change)).catch(() => [])
      : [],
  ]);

  return {
    ...change,
    names,
    baseVersionNumber: versions.find((v) => v.id === change.baseVersionId)
      ?.number,
    files: files.map((e) => ({
      path: e.path,
      content: e.data.toString("base64"),
      executable: e.executable,
    })),
  };
}

/**
 * A proposal's diff at a revision (the newest by default), against
 * `fromRevision` or the version it started from. Cloud only.
 */
export async function changeDiff(
  target: ChangeDiffTarget,
  runtime: RuntimeContext,
): Promise<FileDiff[]> {
  const api = packageApi(target.kind, await cloudConnection(runtime), runtime);

  return api.changeDiff(z.uuid().parse(target.id), {
    revision: target.revision,
    fromRevision: target.fromRevision,
  });
}

async function changeAtRevision(
  target: ChangeRevision,
  runtime: RuntimeContext,
) {
  return {
    api: packageApi(target.kind, await cloudConnection(runtime), runtime),
    id: z.uuid().parse(target.id),
    body: {
      expectedRevision: z.number().int().positive().parse(target.revision),
    },
  };
}

/**
 * Approves or requests changes on the revision the reviewer inspected. Cloud
 * only.
 */
export async function reviewChange(
  decision: ReviewDecision,
  target: ChangeRevision,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(target, runtime);

  return api.review(id, {
    ...body,
    decision: decision === "approve" ? "approve" : "request_changes",
  });
}

/**
 * Closes a proposal without publishing it; the author needs `push --new` to
 * propose again. Cloud only.
 */
export async function rejectChange(
  target: ChangeRevision,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(target, runtime);

  return api.reject(id, body);
}

/**
 * Publishes a proposal at the inspected revision, as its scope's review
 * settings allow. Cloud only.
 */
export async function mergeChange(
  target: ChangeRevision,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(target, runtime);

  return api.merge(id, body);
}

/**
 * Adds a comment to a proposal and returns the updated proposal. Reads
 * `bodyFile`, `replacementFile` and `expectedFile` from disk; a file's closing
 * newline isn't part of the selected lines. Cloud only.
 */
export async function commentOnChange(
  options: CommentOptions,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(options, runtime);
  const text = options.bodyFile
    ? (await inputFile(localPath(options.bodyFile, runtime))).toString("utf8")
    : options.body;

  if (!text?.trim()) {
    throw new CliError(
      "Add the comment with --body <text> or --body-file <path>.",
    );
  }

  if (options.thread) {
    return api.comment(id, z.uuid().parse(options.thread), {
      ...body,
      body: text,
    });
  }

  return api.discuss(id, {
    ...body,
    body: text,
    path: options.path,
    side: options.side,
    startLine: options.startLine,
    endLine: options.endLine,
    replacement: options.replacementFile
      ? selectedText(
          (
            await inputFile(localPath(options.replacementFile, runtime))
          ).toString("utf8"),
        )
      : undefined,
    expectedContent: options.expectedFile
      ? selectedText(
          (await inputFile(localPath(options.expectedFile, runtime))).toString(
            "utf8",
          ),
          options.startLine && options.endLine
            ? options.endLine - options.startLine + 1
            : undefined,
        )
      : undefined,
  });
}

/** Creates a new revision; the author runs `barndog pull` to receive it. */
export async function applySuggestion(
  target: ThreadRevision,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(target, runtime);

  return api.applySuggestion(id, z.uuid().parse(target.thread), body);
}

export async function setDiscussionResolved(
  target: ThreadResolution,
  runtime: RuntimeContext,
): Promise<PackageChange> {
  const { api, id, body } = await changeAtRevision(target, runtime);

  return api.resolve(id, z.uuid().parse(target.thread), {
    ...body,
    resolved: target.resolved,
  });
}
