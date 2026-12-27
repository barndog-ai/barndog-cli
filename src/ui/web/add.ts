/**
 * The add flows behind `barndog ui`: a preview that lists what a source offers,
 * then the same `skills add`, `hooks add` and `mcp add` code the terminal runs,
 * answered from the request instead of prompts.
 */
import type { RuntimeContext } from "../../runtime.js";
import { basename } from "node:path";
import { CliError } from "../../errors.js";
import {
  discoverHooks,
  discoverSkills,
} from "../../features/imports/discover.js";
import {
  assertSourceExists,
  plainFolder,
  readFolder,
} from "../../features/imports/folder.js";
import {
  fetchRemote,
  parseLocation,
  type RemoteRepo,
} from "../../features/imports/remote.js";
import { slugify } from "../../shared/patterns.js";
import type { PackageKind } from "../../config/selection.js";
import type { UpdateMode } from "../../features/imports/local.js";
import { addSkills } from "../add-skills.js";
import { addHook } from "../add-hook.js";
import { addMcp } from "../add-mcp.js";
import type { AddContext, Added, AddOptions } from "../add-asset.js";
import type { AddPrompts } from "../add-prompts.js";
import { displayPath } from "../output.js";
import type { AddPreview } from "./api.js";

/** Every choice comes from the request, so a prompt here is a bug. */
const refusePrompt = () => Promise.reject(new Error("The web UI can't prompt"));

const noPrompts: AddPrompts = {
  chooseMany: refusePrompt,
  chooseOne: refusePrompt,
  text: refusePrompt,
  yes: refusePrompt,
  paste: refusePrompt,
};

/** Runs an add flow with no terminal: the page reads what the flow returns, not what it prints. */
const withoutTerminal = (runtime: RuntimeContext): AddContext => ({
  runtime,
  interactive: false,
  write: () => {},
  prompts: noPrompts,
});

/** A plain folder is read in place; anything else is fetched with Git, never prompting. */
async function withSource<T>(
  source: string,
  runtime: RuntimeContext,
  use: (remote: RemoteRepo) => Promise<T>,
): Promise<T> {
  assertSourceExists(source, runtime);
  const folder = await plainFolder(source, runtime);
  if (folder) {
    return use(await readFolder(folder, runtime));
  }

  return fetchRemote(
    parseLocation(source),
    { allowPrompt: false },
    use,
    runtime,
  );
}

/** What a source offers, before anything is added. */
export async function previewAdd(
  kind: PackageKind,
  source: string,
  runtime: RuntimeContext,
): Promise<AddPreview> {
  const folder = (await plainFolder(source, runtime)) !== null;
  if (kind === "hook" && folder) {
    throw new CliError(
      `${source} isn't a Git repo, and Hooks can only be added from one for now.`,
      "Commit the Hook to a Git repo, then add it from there",
    );
  }

  return withSource(source, runtime, (remote) => {
    if (kind === "skill") {
      const { skills, skipped } = discoverSkills(remote);

      return Promise.resolve({
        candidates: skills.map((skill) => ({
          name: skill.name,
          root: skill.root,
          description: skill.description,
        })),
        skipped: skipped.map((skip) => `${skip.path}: ${skip.reason}`),
        folder,
      });
    }

    const fallback = slugify(basename(source.replace(/\/$/, ""))) || "hook";
    const { candidates, skipped } = discoverHooks(remote, fallback);
    const packages = candidates.flatMap((c) =>
      c.type === "package" ? [c] : [],
    );

    if (!packages.length && candidates.length) {
      throw new CliError(
        "This repo has hook scripts but no packaged Hook, so events must be chosen for each coding tool.",
        `barndog hooks add ${source}`,
      );
    }

    return Promise.resolve({
      candidates: packages.map((hook) => ({
        name: hook.name,
        root: hook.root,
        description: hook.description,
      })),
      skipped: skipped.map((skip) => `${skip.path}: ${skip.reason}`),
      folder,
    });
  });
}

/** The chosen Skills or packaged Hooks of a source, added to the local workspace. */
export function addPackages(
  request: {
    kind: PackageKind;
    source: string;
    only: string[];
    as?: string;
    updates?: UpdateMode;
    transfer?: "copy" | "move";
  },
  runtime: RuntimeContext,
): Promise<Added> {
  const options: AddOptions = {
    only: request.only,
    as: request.as,
    updates: request.updates,
    copy: request.transfer === "copy",
    move: request.transfer === "move",
  };

  const context = withoutTerminal(runtime);

  return request.kind === "skill"
    ? addSkills(request.source, options, context)
    : addHook(request.source, options, context);
}

/** MCP servers from pasted JSON, added to the local workspace. */
export async function addMcpJson(
  request: { json: string; name?: string; oauth?: boolean; replace?: boolean },
  runtime: RuntimeContext,
): Promise<Added> {
  const { name, json: config, oauth, replace } = request;
  const { added, notes, signIn, backups, events } = await addMcp(
    name,
    { config, oauth, replace },
    withoutTerminal(runtime),
  );

  return {
    added,
    notes: [
      ...notes.map(({ server, text }) => `${server}: ${text}`),
      ...signIn.map(
        ({ server }) =>
          `${server} signs in through each coding tool. Its details list the command for each.`,
      ),
      ...backups.map((file) => `Backup: ${displayPath(file, runtime)}`),
    ],
    events,
  };
}
