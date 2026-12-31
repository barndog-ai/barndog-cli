import type { RuntimeContext } from "../../runtime.js";
import { readSettings, type Settings } from "../../config/settings.js";
import { selectionState } from "../../config/environment.js";
import { UUID_V4 } from "../../shared/patterns.js";
import { ownerLabel, matchesOwner } from "../server/owner.js";
import type { InvalidKnowledge } from "../workspace/format.js";
import { localOverlay } from "../workspace/overlay.js";
import { openRepoSource } from "../workspace/workspace-source.js";
import {
  readableKnowledge,
  readableLocalKnowledge,
  type KnowledgeIdentity,
  type ReadableDocument,
} from "./documents.js";

export { knowledgeDocument, type KnowledgeDocument } from "./documents.js";

/** A document on this developer's list, without its text. */
export type KnowledgeListing = Omit<ReadableDocument, "owner" | "followers"> & {
  /** Who owns it, as commands name scopes: `org`, `team/<slug>`, `local`… */
  owner: string;
  /**
   * What put it on the list: the organization, each subscribed team or
   * repository that owns or follows it, and `you` for one installed by hand,
   * a personal one and one in the local folder.
   */
  addedBy: string[];
  /** Whether session start lists it: an `always` document while listing is on. */
  listedAtStart: boolean;
  /** Whether `get` needs `--owner`, because another readable document has the name. */
  sharedName: boolean;
};

/** A readable document that isn't on the list. */
type UnlistedKnowledge = Pick<
  KnowledgeListing,
  "id" | "name" | "description" | "owner"
> & {
  /** The developer took it off, so installing brings it back. */
  removed: boolean;
};

export type KnowledgeOverview = {
  listed: KnowledgeListing[];
  unlisted: UnlistedKnowledge[];
};

/** Knowledge files that can't be read, so they don't vanish without a word. */
export async function knowledgeProblems(
  runtime: RuntimeContext,
): Promise<InvalidKnowledge[]> {
  const { home } = runtime;

  const settings = await readSettings(home);
  if (!settings) {
    return [];
  }

  const sources = [
    openRepoSource(settings, runtime, { refresh: "none" }),
    localOverlay(settings, runtime),
  ].flatMap((source) => (source ? [source] : []));

  const models = await Promise.all(sources.map((source) => source.model()));

  return [
    ...new Map(
      models.flatMap((m) => m.invalidKnowledge).map((p) => [p.path, p]),
    ).values(),
  ];
}

/**
 * What puts a document on the list besides installing it. The organization's
 * documents reach everyone; a disabled subscription lists nothing.
 */
export function suppliedBy(
  doc: Pick<ReadableDocument, "owner" | "followers">,
  settings: Settings | null,
  identity: KnowledgeIdentity,
): string[] {
  const { owner } = doc;
  const mine = owner.type === "dev" && owner.id === identity.developerId;
  if (owner.localOnly || mine) {
    return ["you"];
  }

  const subscribed = new Set(
    (settings ? selectionState(settings).subscriptions : [])
      .filter((subscription) => subscription.enabled)
      .map((subscription) => subscription.scope.id),
  );

  return [owner, ...doc.followers]
    .filter((scope) => scope.type === "org" || subscribed.has(scope.id))
    .map(ownerLabel);
}

/** Every readable document: those on the developer's list, and the others. */
export async function knowledgeOverview(
  runtime: RuntimeContext,
): Promise<KnowledgeOverview> {
  const settings = await readSettings(runtime.home);
  const { documents, identity } = await readableKnowledge(runtime);
  const installed = new Set(settings?.knowledgeDocuments?.installed);
  const removed = new Set(settings?.knowledgeDocuments?.removed);
  const listed: KnowledgeListing[] = [];
  const unlisted: UnlistedKnowledge[] = [];

  for (const doc of documents) {
    const { followers, ...rest } = doc;
    void followers;
    const owner = ownerLabel(doc.owner);
    const addedBy = [
      ...new Set([
        ...suppliedBy(doc, settings, identity),
        ...(installed.has(doc.id) ? ["you"] : []),
      ]),
    ];

    if (removed.has(doc.id) || !addedBy.length) {
      const { id, name, description } = doc;
      unlisted.push({
        id,
        name,
        description,
        owner,
        removed: removed.has(doc.id),
      });

      continue;
    }

    listed.push({
      ...rest,
      owner,
      addedBy,
      listedAtStart:
        settings?.knowledge !== false && doc.accessMode === "always",
      sharedName: documents.some(
        (other) => other.id !== doc.id && other.name === doc.name,
      ),
    });
  }

  return { listed, unlisted };
}

/** The developer's list, optionally only the documents listed at session start. */
export async function knowledgeList(
  always = false,
  runtime: RuntimeContext,
): Promise<KnowledgeListing[]> {
  const { listed } = await knowledgeOverview(runtime);

  return listed.filter((doc) => !always || doc.accessMode === "always");
}

/** One of the documents a name can mean, and whose it is. */
export type NamedKnowledge = Pick<
  KnowledgeListing,
  "id" | "name" | "description" | "owner"
>;

/**
 * The readable documents called `name`, or the one with that ID, narrowed to
 * an owner. When the shared workspace can't be reached, one in the local
 * folder still answers.
 */
export async function knowledgeNamed(
  name: string,
  owner: string | undefined,
  runtime: RuntimeContext,
): Promise<NamedKnowledge[]> {
  const matching = (
    documents: readonly ReadableDocument[],
    identity: KnowledgeIdentity,
  ) =>
    documents
      .filter(
        (doc) =>
          (doc.name === name || doc.id === name) &&
          (!owner || matchesOwner(doc.owner, owner, identity)),
      )
      .map((doc) => ({
        id: doc.id,
        name: doc.name,
        description: doc.description,
        owner: ownerLabel(doc.owner),
      }));

  try {
    const { documents, identity } = await readableKnowledge(runtime, {
      name: UUID_V4.test(name) ? undefined : name,
    });

    return matching(documents, identity);
  } catch (error) {
    const local = matching(await readableLocalKnowledge(runtime), {
      organizationId: "",
    });

    if (!local.length) {
      throw error;
    }

    return local;
  }
}

/** One or more line breaks in a row, LF or CRLF. */
const LINE_BREAKS = /[\r\n]+/g;

/**
 * A description on one line, as each entry of the startup index needs:
 * `Reviews\r\ndiffs\n\nfast` → `Reviews diffs fast`.
 *
 * @internal Exported for its table test in `src/tests/patterns.test.ts`.
 */
export const oneLine = (text: string) => text.replace(LINE_BREAKS, " ");

/**
 * Formats a newline-separated session-start index with single-line
 * descriptions; no documents produce an empty string. An entry names its owner
 * only where the name alone wouldn't do, to keep the index short.
 */
export function knowledgeIndexText(
  documents: readonly Pick<
    KnowledgeListing,
    "name" | "description" | "owner" | "sharedName"
  >[],
) {
  if (!documents.length) {
    return "";
  }

  const shared = documents.some((doc) => doc.sharedName);

  return [
    `Available knowledge (retrieve full content with barndog knowledge get <name>${shared ? ", adding --owner <owner> where an entry names one" : ""}):`,
    ...documents.map(
      (doc) =>
        `- ${doc.name}${doc.sharedName ? ` (owner: ${doc.owner})` : ""}: ${oneLine(doc.description)}`,
    ),
  ].join("\n");
}
