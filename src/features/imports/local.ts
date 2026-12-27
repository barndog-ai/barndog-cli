import { writePackage, readDirectory } from "../workspace/directory.js";
import type { RuntimeContext } from "../../runtime.js";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  packageFingerprint,
  type PackageEntry,
} from "@barndog-ai/api-contract/package";
import {
  diffEntries,
  type FileDiff,
} from "@barndog-ai/api-contract/collaboration";

import { selectionState, withSelection } from "../../config/environment.js";
import {
  readSettings,
  saveSettings,
  SetupRequiredError,
  type LocalWorkspace,
  type Settings,
} from "../../config/settings.js";
import { CliError, friendlyHint, friendlyMessage } from "../../errors.js";
import { renameSkillEntries } from "../workspace/installed.js";
import { assertAssetName, assetPath } from "../workspace/format.js";
import { withLocalSubscription } from "../workspace/overlay.js";
import { localWorkspace } from "../workspace/setup.js";
import { localRepoSource } from "../workspace/repo-source.js";
import { folderEntries, type SkillCandidate } from "./discover.js";
import { fetchRemote, type RemoteRepo } from "./remote.js";
import { assetKinds } from "../asset-kinds/index.js";
import { packageKindList, type PackageKind } from "../../config/selection.js";
import { defined } from "../../shared/lookup.js";
import { z } from "zod";
import { splitFrontMatter, yamlName } from "../../shared/patterns.js";
import { localWorkspaceFiles } from "../../config/paths.js";
import { ifExists, readJsonIfExists, writeAtomic } from "../../shared/files.js";
import { POSIX_MODE } from "../../shared/constants.js";

/**
 * Imported-content update policy: independent fork, explicit manual updates, or
 * automatic updates.
 */
export type UpdateMode = "fork" | "manual" | "auto";

const importRecordSchema = z.looseObject({
  kind: z.enum(packageKindList),
  name: z.string(),
  mode: z.enum(["manual", "auto"]),
  url: z.string(),
  ref: z.string().nullable(),
  root: z.string(),
  commit: z.string(),
  /** Set for Hooks built by the picker: only these files come from the repo. */
  files: z.array(z.string()).optional(),
  fingerprint: z.string(),
});

type ImportRecord = z.infer<typeof importRecordSchema>;

const sourcesSchema = z.looseObject({
  checkedAt: z.string().optional(),
  imports: z.array(importRecordSchema),
});

type Sources = z.infer<typeof sourcesSchema>;

async function readSources(folder: string): Promise<Sources> {
  return (
    (await readJsonIfExists(
      localWorkspaceFiles(folder).sources,
      sourcesSchema,
    )) ?? { imports: [] }
  );
}

const writeSources = (folder: string, sources: Sources) =>
  writeAtomic(
    localWorkspaceFiles(folder).sources,
    JSON.stringify(sources, null, 2) + "\n",
    { mode: POSIX_MODE.regularFile },
  );

/** Stops following a repository for an asset whose local folder is gone. */
export async function forgetImport(folder: string, kind: string, name: string) {
  const sources = await readSources(folder);
  const kept = sources.imports.filter(
    (entry) => entry.kind !== kind || entry.name !== name,
  );

  if (kept.length !== sources.imports.length) {
    await writeSources(folder, { ...sources, imports: kept });
  }
}

/** The repository an asset still follows, or null for a fork or one made here. */
export async function importedFrom(
  kind: "skill" | "hook",
  name: string,
  runtime: RuntimeContext,
) {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (!settings || !settings.localWorkspace) {
    return null;
  }

  const { imports } = await readSources(settings.localWorkspace.path);

  return imports.find((e) => e.kind === kind && e.name === name) ?? null;
}

/** Adding always lands in the local folder, creating it on first use. */
export async function ensureLocalWorkspace(
  runtime: RuntimeContext,
): Promise<LocalWorkspace> {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (!settings) {
    throw new SetupRequiredError();
  }

  if (settings.localWorkspace) {
    return settings.localWorkspace;
  }

  const workspace = await localWorkspace(runtime);
  const kept = await localRepoSource(workspace, runtime).model();
  const next: Settings = {
    ...settings,
    localWorkspace: workspace,
  };

  await saveSettings(
    withSelection(next, withLocalSubscription(selectionState(next), kept)),
    home,
  );

  return workspace;
}

function folderFor(kind: PackageKind, name: string) {
  assertAssetName(
    name,
    `barndog ${assetKinds[kind].command} add <source> --as <new-name>`,
  );

  return assetPath("org", kind, name);
}

/** Refuses a destination that holds anything: a file, or a folder with entries. */
async function assertFree(root: string, kind: PackageKind, name: string) {
  const info = await ifExists(stat(root));
  if (!info || (info.isDirectory() && !(await readdir(root)).length)) {
    return;
  }

  throw new CliError(
    `A local ${assetKinds[kind].one} named ${name} already exists at ${root}.`,
    `barndog ${assetKinds[kind].command} add <source> --as <new-name>`,
  );
}

/**
 * Refuses names the local workspace can't take, before the first of them is
 * written, so adding several assets never stops halfway.
 */
export async function assertNamesFree(
  kind: PackageKind,
  names: readonly string[],
  runtime: RuntimeContext,
) {
  const folders = names.map((name) => ({ name, path: folderFor(kind, name) }));
  const workspace = await ensureLocalWorkspace(runtime);
  for (const { name, path } of folders) {
    await assertFree(join(workspace.path, path), kind, name);
  }
}

/**
 * Writes imported package files into the local workspace and records upstream
 * tracking unless the mode is fork.
 */
export async function saveImported(
  input: {
    kind: "skill" | "hook";
    name: string;
    entries: PackageEntry[];
    mode: UpdateMode;
    remote: RemoteRepo;
    root: string;
    files?: string[];
  },
  runtime: RuntimeContext,
) {
  const relative = folderFor(input.kind, input.name);
  const workspace = await ensureLocalWorkspace(runtime);
  const target = join(workspace.path, relative);
  await assertFree(target, input.kind, input.name);
  await mkdir(target, { recursive: true });
  await rm(target, { recursive: true, force: true });
  await writePackage(target, input.entries, runtime);
  // Read back, so Windows (no executable bits) records what an update will see.
  const fingerprint = packageFingerprint(await readDirectory(target, runtime));
  // A record left by an earlier import of this name goes either way: a fork
  // stops following its repository.
  const sources = await readSources(workspace.path);
  const before = sources.imports.length;
  sources.imports = sources.imports.filter(
    (entry) => !(entry.kind === input.kind && entry.name === input.name),
  );

  if (input.mode !== "fork") {
    sources.imports.push({
      kind: input.kind,
      name: input.name,
      mode: input.mode,
      url: input.remote.url,
      ref: input.remote.ref,
      root: input.root,
      commit: input.remote.commit,
      ...(input.files ? { files: input.files } : {}),
      fingerprint,
    });
  }

  if (sources.imports.length !== before || input.mode !== "fork") {
    await writeSources(workspace.path, sources);
  }

  return { path: target };
}

export function renamedSkill(skill: SkillCandidate, name: string) {
  return skill.name === name
    ? skill.entries
    : renameSkillEntries(skill.entries, name);
}

function latestEntries(
  record: ImportRecord,
  remote: RemoteRepo,
  current: PackageEntry[],
) {
  const all = folderEntries(remote, record.root);
  if (!all.length) {
    throw new CliError(
      `${record.root || "That folder"} no longer exists in ${record.url}.`,
    );
  }

  const { files } = record;
  if (files) {
    const manifest = defined(
      current.find((entry) => entry.path === "hook.yaml"),
      `${record.name} has no hook.yaml`,
    );

    return [...all.filter((entry) => files.includes(entry.path)), manifest];
  }

  if (record.kind === "skill") {
    const skill = all.find((entry) => entry.path === "SKILL.md");
    const front = skill && splitFrontMatter(skill.data.toString("utf8"));
    const manifestName = front ? yamlName(front.yaml) : undefined;

    return manifestName && manifestName !== record.name
      ? renameSkillEntries(all, record.name)
      : all;
  }

  return all;
}

/** An imported asset brought up to its repository's latest commit. */
export type ImportUpdate = {
  name: string;
  commit: string;
  changes: FileDiff[];
};

/** Refuses an imported asset whose local copy has edits an update would lose. */
function assertUnedited(record: ImportRecord, current: PackageEntry[]) {
  if (packageFingerprint(current) !== record.fingerprint) {
    throw new CliError(
      `${record.name} was edited locally, so updating would lose those edits.`,
      `barndog ${assetKinds[record.kind].command} update ${record.name} --force`,
    );
  }
}

async function applyUpdate(
  folder: string,
  sources: Sources,
  record: ImportRecord,
  options: {
    force?: boolean;
    dryRun?: boolean;
    allowPrompt: boolean;
    runtime: RuntimeContext;
  },
): Promise<ImportUpdate> {
  const { runtime } = options;
  const target = join(folder, folderFor(record.kind, record.name));
  const current = await readDirectory(target, runtime);
  if (!options.force) {
    assertUnedited(record, current);
  }

  return fetchRemote(
    { url: record.url, rest: null, ref: record.ref, path: record.root },
    { allowPrompt: options.allowPrompt },
    async (remote) => {
      const next = latestEntries(record, remote, current);
      const changes = await diffEntries(current, next);
      if (changes.length && !options.dryRun) {
        await rm(target, { recursive: true, force: true });
        await writePackage(target, next, runtime);
        record.commit = remote.commit;
        record.fingerprint = packageFingerprint(
          await readDirectory(target, runtime),
        );

        await writeSources(folder, sources);
      }

      return { name: record.name, commit: remote.commit, changes };
    },
    runtime,
  );
}

export type ImportUpdateOptions = {
  force?: boolean;
  dryRun?: boolean;
  /** Whether Git may ask for a password in the terminal; it may by default. */
  allowPrompt?: boolean;
};

/** `barndog skills update`: brings imported assets up to their source on request. */
export async function updateImported(
  kind: "skill" | "hook",
  name: string | undefined,
  options: ImportUpdateOptions,
  runtime: RuntimeContext,
): Promise<ImportUpdate[]> {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (!settings || !settings.localWorkspace) {
    throw new CliError("This machine has no assets added from a repo.");
  }

  const folder = settings.localWorkspace.path;
  const sources = await readSources(folder);
  const records = sources.imports.filter(
    (entry) => entry.kind === kind && (!name || entry.name === name),
  );

  if (name && !records.length) {
    throw new CliError(
      `${name} wasn't added from a repo, so it has nothing to update from.`,
    );
  }

  const results: ImportUpdate[] = [];
  for (const record of records) {
    results.push(
      await applyUpdate(folder, sources, record, {
        ...options,
        allowPrompt: options.allowPrompt ?? true,
        runtime,
      }),
    );
  }

  return results;
}

/** An imported asset compared with its repository: what an update would change, or why there can't be one. */
export type ImportCheck =
  | ({ type: "compared" } & ImportUpdate)
  | { type: "problem"; name: string; problem: string; fix?: string };

const importProblem = (record: ImportRecord, error: unknown): ImportCheck => ({
  type: "problem",
  name: record.name,
  problem: friendlyMessage(error),
  fix: friendlyHint(error),
});

/** Compares the assets that came from one branch of one repository, fetching it once. */
async function checkRepository(
  folder: string,
  source: { url: string; ref: string | null; records: ImportRecord[] },
  runtime: RuntimeContext,
): Promise<ImportCheck[]> {
  const { url, ref, records } = source;
  const check = async (
    record: ImportRecord,
    remote: RemoteRepo,
  ): Promise<ImportCheck> => {
    const target = join(folder, folderFor(record.kind, record.name));
    const current = await readDirectory(target, runtime);
    assertUnedited(record, current);
    const next = latestEntries(record, remote, current);

    return {
      type: "compared",
      name: record.name,
      commit: remote.commit,
      changes: await diffEntries(current, next),
    };
  };

  try {
    return await fetchRemote(
      { url, rest: null, ref },
      { allowPrompt: false },
      (remote) =>
        Promise.all(
          records.map((record) =>
            check(record, remote).catch((error: unknown) =>
              importProblem(record, error),
            ),
          ),
        ),
      runtime,
    );
  } catch (error) {
    return records.map((record) => importProblem(record, error));
  }
}

/**
 * Compares every asset imported from a repository with what the repository has
 * now, changing nothing. One that can't be compared doesn't stop the rest.
 */
export async function checkImports(
  kind: PackageKind,
  runtime: RuntimeContext,
): Promise<ImportCheck[]> {
  const settings = await readSettings(runtime.home);
  if (!settings?.localWorkspace) {
    return [];
  }

  const { path } = settings.localWorkspace;
  const { imports } = await readSources(path);
  const sources: {
    url: string;
    ref: string | null;
    records: ImportRecord[];
  }[] = [];

  for (const record of imports.filter((entry) => entry.kind === kind)) {
    const { url, ref } = record;
    const source = sources.find((s) => s.url === url && s.ref === ref);
    if (source) {
      source.records.push(record);
    } else {
      sources.push({ url, ref, records: [record] });
    }
  }

  const checks = await Promise.all(
    sources.map((source) => checkRepository(path, source, runtime)),
  );

  return checks.flat();
}

/** Background refresh policy: check at most every five minutes (milliseconds). */
const FOLLOW_INTERVAL_MS = 300000;

/** Runs before sync. A repo that fails or was edited locally never blocks delivery. */
export async function followImports(
  folder: string,
  policy: "always" | "auto" | "none",
  runtime: RuntimeContext,
) {
  const sources = await readSources(folder);
  const followed = sources.imports.filter((entry) => entry.mode === "auto");
  const notices: string[] = [];
  if (!followed.length || policy === "none") {
    return notices;
  }

  if (
    policy === "auto" &&
    sources.checkedAt &&
    Date.now() - Date.parse(sources.checkedAt) < FOLLOW_INTERVAL_MS
  ) {
    return notices;
  }

  for (const record of followed) {
    await applyUpdate(folder, sources, record, {
      allowPrompt: false,
      runtime,
    }).catch((error: unknown) => {
      notices.push(
        `${record.name} wasn't updated from its repo: ${friendlyMessage(error)}`,
      );
    });
  }

  sources.checkedAt = new Date().toISOString();
  await writeSources(folder, sources);

  return notices;
}
