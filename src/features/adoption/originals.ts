/**
 * Taking an asset out of its coding tool and putting it back. Each step checks
 * the disk first, so running it again after a crash does only what is left.
 */
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readlink,
  rename,
  rm,
  symlink,
  unlink,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { parse as parseJsonc } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";

import { CliError } from "../../errors.js";
import {
  adapters,
  nativeFile,
  skillDirectory,
  type Harness,
} from "../../harnesses/registry.js";
import { barndogPaths } from "../../config/paths.js";
import { directoryLinkType } from "../../platform.js";
import type { RuntimeContext } from "../../runtime.js";
import { ifExists, readIfExists, writeAtomic } from "../../shared/files.js";
import { asRecord, errorCode, isRecord } from "../../shared/values.js";
import type { NamedKind } from "../environment/names.js";
import { patchNative, type NativeEntry } from "../native/configuration.js";
import type { Adoption, Original } from "./record.js";

type EntryOriginal = Extract<Original, { type: "entry" }>;

/** A rename can't cross disks, so a folder on another one is copied, then removed. */
async function moveFolder(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if (errorCode(error) !== "EXDEV") {
      throw error;
    }

    await cp(from, to, { recursive: true, verbatimSymlinks: true });
    await rm(from, { recursive: true, force: true });
  }
}

const nativeEntry = (
  harness: Harness,
  original: EntryOriginal,
): NativeEntry => ({
  id: "adoption",
  kind: original.kind,
  harness,
  file: original.file,
  key: original.key,
  value: original.value,
});

const settingsData = (file: string, text: string) =>
  asRecord(file.endsWith(".toml") ? parseToml(text) : parseJsonc(text));

const serverEntry = (
  harness: Harness,
  name: string,
  data: Record<string, unknown>,
) =>
  asRecord(
    adapters[harness].mcp.path.reduce<unknown>(
      (value, key) => asRecord(value)[key],
      data,
    ),
  )[name];

/** The developer's own Skill or MCP server `name` in one tool, whatever it holds; null when it has none. */
export async function findOriginal(
  { harness, kind, name }: { harness: Harness; kind: NamedKind; name: string },
  home: string,
): Promise<Original | null> {
  if (kind === "skill") {
    const path = join(skillDirectory(harness, home), name);
    const info = await ifExists(lstat(path));
    if (!info) {
      return null;
    }

    return info.isSymbolicLink()
      ? { type: "link", path, target: await readlink(path) }
      : { type: "folder", path };
  }

  const file = nativeFile(harness, "mcp", home);
  const text = await readIfExists(file);
  const value =
    text === null
      ? undefined
      : serverEntry(harness, name, settingsData(file, text));

  if (value !== undefined && !isRecord(value)) {
    throw new CliError(
      `${name} in ${file} isn't an MCP server BarnDog can back up.`,
      `Correct or remove ${name} in that file, then run barndog sync`,
    );
  }

  return value ? { type: "entry", kind, file, key: name, value } : null;
}

/** Saves each settings file as the developer left it, before BarnDog's first change. */
export async function backUpSettings(record: Adoption, home: string) {
  const { settings } = barndogPaths(home).adoption(record.id);
  for (const { original } of record.items) {
    if (
      original.type !== "entry" ||
      record.files.some((saved) => saved.file === original.file)
    ) {
      continue;
    }

    const backup = join(
      settings,
      `${record.files.length + 1}-${basename(original.file)}`,
    );

    await mkdir(settings, { recursive: true });
    await copyFile(original.file, backup);
    record.files.push({ file: original.file, backup });
  }
}

/** Whether the tool's settings file holds this entry exactly as it was adopted. */
function holds(text: string | null, harness: Harness, original: EntryOriginal) {
  if (text === null) {
    return false;
  }

  const data = settingsData(original.file, text);

  if (original.kind === "mcp") {
    return isDeepStrictEqual(
      serverEntry(harness, original.key, data),
      original.value,
    );
  }

  const list = asRecord(data.hooks)[original.key];

  return (
    Array.isArray(list) &&
    list.some((entry) => isDeepStrictEqual(entry, original.value))
  );
}

/** Takes an asset out of its tool; a Skill folder moves to `backup`. */
export async function takeOut(
  harness: Harness,
  original: Original,
  backup: string | undefined,
) {
  switch (original.type) {
    case "folder": {
      if (!backup) {
        throw new Error("A Skill folder is adopted without a backup path");
      }

      if ((await ifExists(lstat(original.path))) !== null) {
        await moveFolder(original.path, backup);
      }

      return;
    }

    case "link": {
      if ((await ifExists(lstat(original.path))) !== null) {
        await unlink(original.path);
      }

      return;
    }

    case "entry": {
      const text = await readIfExists(original.file);
      if (holds(text, harness, original)) {
        await writeAtomic(
          original.file,
          patchNative(text, [nativeEntry(harness, original)], []),
        );
      }

      return;
    }
  }
}

/** Puts an asset back where it was, refusing to replace anything that took its place. */
export async function putBack(
  harness: Harness,
  original: Original,
  backup: string | undefined,
  runtime: RuntimeContext,
) {
  const occupied = (path: string) =>
    new CliError(
      `${path} exists again, so BarnDog can't put your original back there.`,
      "Move it aside, then run the same command again",
    );

  switch (original.type) {
    case "folder": {
      const saved = backup && (await ifExists(lstat(backup)));
      if (!backup || !saved) {
        return;
      }

      if ((await ifExists(lstat(original.path))) !== null) {
        throw occupied(original.path);
      }

      await moveFolder(backup, original.path);

      return;
    }

    case "link": {
      const existing = await ifExists(lstat(original.path));
      if (existing) {
        if (
          existing.isSymbolicLink() &&
          (await readlink(original.path)) === original.target
        ) {
          return;
        }

        throw occupied(original.path);
      }

      await mkdir(dirname(original.path), { recursive: true });
      await symlink(
        original.target,
        original.path,
        directoryLinkType(runtime.platform),
      );

      return;
    }

    case "entry": {
      const text = await readIfExists(original.file);
      if (!holds(text, harness, original)) {
        await writeAtomic(
          original.file,
          patchNative(text, [], [nativeEntry(harness, original)]),
        );
      }

      return;
    }
  }
}
