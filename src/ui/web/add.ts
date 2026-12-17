/**
 * The add flows behind `barndog ui`: a preview that lists what a source offers,
 * then the same `skills add`, `hooks add` and `mcp add` code the terminal runs,
 * answered from the request instead of prompts.
 */
import type { RuntimeContext } from "../../runtime.js";
import { basename } from "node:path";
import { stripVTControlCharacters } from "node:util";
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
import type { AddContext, AddOptions } from "../add-asset.js";
import type { AddPrompts } from "../add-prompts.js";
import type { AddPreview, AddReport } from "./api.js";

/** Every choice comes from the request, so a prompt here is a bug. */
const refusePrompt = () => Promise.reject(new Error("The web UI can't prompt"));

const noPrompts: AddPrompts = {
  chooseMany: refusePrompt,
  chooseOne: refusePrompt,
  text: refusePrompt,
  yes: refusePrompt,
  paste: refusePrompt,
};

/** Runs an add flow without a terminal and returns what it printed. */
async function reported(
  runtime: RuntimeContext,
  run: (context: AddContext) => Promise<void>,
): Promise<AddReport> {
  const lines: string[] = [];
  await run({
    runtime,
    interactive: false,
    write: (line) => lines.push(stripVTControlCharacters(line)),
    prompts: noPrompts,
  });

  return { lines };
}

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
): Promise<AddReport> {
  const options: AddOptions = {
    only: request.only,
    as: request.as,
    updates: request.updates,
    copy: request.transfer === "copy",
    move: request.transfer === "move",
  };

  return reported(runtime, (context) =>
    request.kind === "skill"
      ? addSkills(request.source, options, context)
      : addHook(request.source, options, context),
  );
}

/** MCP servers from pasted JSON, added to the local workspace. */
export function addMcpJson(
  request: { json: string; as?: string; oauth?: boolean; replace?: boolean },
  runtime: RuntimeContext,
): Promise<AddReport> {
  return reported(runtime, (context) =>
    addMcp(
      undefined,
      {
        config: request.json,
        as: request.as,
        oauth: request.oauth,
        replace: request.replace,
      },
      context,
    ),
  );
}
