/** `barndog restore`: bring back an original BarnDog adopted, or set aside for a workspace asset. */
import { selectionState } from "../../config/environment.js";
import { readSettings } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import type { Harness } from "../../harnesses/registry.js";
import type { RuntimeContext } from "../../runtime.js";
import { locked } from "../environment/transaction.js";
import { assertCopiesUnedited } from "./copies.js";
import {
  readAdoptions,
  summary,
  type AdoptedAsset,
  type AdoptedItem,
  type Adoption,
  type NativeAssetKind,
  type WorkspaceAsset,
} from "./record.js";
import { restore } from "./restore.js";

/** An original `barndog restore` can bring back, in every tool that had it. */
export type Restorable = {
  /** `skill/notes`, which tells it from an MCP server of the same name. */
  key: string;
  kind: NativeAssetKind;
  name: string;
  harnesses: Harness[];
  /** When BarnDog took it over. */
  createdAt: string;
  /** The origin of the workspace asset used instead; absent when it was adopted. */
  replacedBy?: string;
};

export type RestoreTarget = {
  /** Its name, or `kind/name` when two kinds share one. */
  name: string;
  /** Restore even when BarnDog's copy was edited since, losing those edits. */
  force?: boolean;
};

export type RestoreResult = {
  restored: AdoptedAsset[];
  /** Workspace assets that stay disabled, because yours has the name again. */
  disabled: WorkspaceAsset[];
};

type Candidate = Restorable & { record: Adoption; items: AdoptedItem[] };

const candidateKey = ({ kind, name }: Pick<AdoptedItem, "kind" | "name">) =>
  `${kind}/${name}`;

/** The newest original of each kind and name that hasn't gone back yet. */
async function candidates(home: string): Promise<Candidate[]> {
  const found = new Map<string, Candidate>();
  for (const record of await readAdoptions(home)) {
    const open = record.items.filter((item) => !item.undone);
    for (const { kind, name } of open) {
      const key = candidateKey({ kind, name });
      if (found.has(key)) {
        continue;
      }

      const items = open.filter((item) => candidateKey(item) === key);
      found.set(key, {
        key,
        kind,
        name,
        harnesses: items.map((item) => item.harness),
        createdAt: record.createdAt,
        replacedBy: record.instead?.origin,
        record,
        items,
      });
    }
  }

  return [...found.values()];
}

/** What `barndog restore` can bring back, newest first. */
export async function listRestorable(home: string): Promise<Restorable[]> {
  return (await candidates(home)).map(
    ({ key, kind, name, harnesses, createdAt, replacedBy }) => ({
      key,
      kind,
      name,
      harnesses,
      createdAt,
      replacedBy,
    }),
  );
}

async function findCandidate(name: string, home: string): Promise<Candidate> {
  const matches = (await candidates(home)).filter(
    (candidate) => candidate.name === name || candidate.key === name,
  );

  const [match, other] = matches;
  if (!match) {
    throw new CliError(
      `BarnDog has no original named ${name} to restore.`,
      "barndog restore",
    );
  }

  if (other) {
    throw new CliError(
      `More than one of your originals is named ${name}: ${matches.map(({ key }) => key).join(", ")}.`,
      `barndog restore ${match.key}`,
    );
  }

  return match;
}

/** The workspace assets that want the restored name and are disabled now. */
async function disabledFor(
  { record, items }: Candidate,
  home: string,
): Promise<WorkspaceAsset[]> {
  const settings = await readSettings(home);
  const disabled = settings ? selectionState(settings).disabledAssetIds : [];
  const replaced = (record.replaced ?? []).filter((asset) =>
    items.some((item) => item.copy === asset.copy),
  );

  return [...replaced, ...(record.instead ? [record.instead] : [])]
    .filter((asset) => disabled.includes(asset.id))
    .map(({ id, kind, name, origin }) => ({ id, kind, name, origin }));
}

/** Puts one original back in its tools and leaves its name to it. */
export async function restoreOriginal(
  target: RestoreTarget,
  runtime: RuntimeContext,
): Promise<RestoreResult> {
  const { home } = runtime;

  return locked(runtime, async () => {
    const candidate = await findCandidate(target.name, home);
    const { record, items } = candidate;
    if (record.status === "pending" && !record.instead) {
      throw new CliError(
        "That adoption didn't finish, so it can only be undone as a whole.",
        `barndog adopt undo ${record.id}`,
      );
    }

    if (!target.force) {
      await assertCopiesUnedited(
        items,
        `barndog restore ${target.name} --force`,
        runtime,
      );
    }

    await restore(record, items, runtime, "disable");

    return {
      restored: summary(record).items.filter((asset) =>
        items.some((item) => item.key === asset.key),
      ),
      disabled: await disabledFor(candidate, home),
    };
  });
}
