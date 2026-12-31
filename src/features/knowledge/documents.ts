/**
 * Reads knowledge from where this machine's workspace keeps it: a BarnDog
 * server or a Git repository, and the local folder kept beside either.
 */
import type { RuntimeContext } from "../../runtime.js";
import type { z } from "zod";
import {
  knowledgeDocumentSchema,
  knowledgeIndexSchema,
  type KnowledgeContent,
} from "@barndog-ai/api-contract";

import { readSettings, type Settings } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import { apiClient } from "../auth/transport.js";
import { parsed } from "../server/client.js";
import { connection } from "../server/connection.js";
import { allPages, PAGE_SIZE } from "../server/pages.js";
import type { RepoKnowledge } from "../workspace/format.js";
import { activeLocal, localOverlay } from "../workspace/overlay.js";
import { openRepoSource } from "../workspace/workspace-source.js";

type KnowledgeIndex = z.infer<typeof knowledgeIndexSchema>;

type KnowledgeOwner = {
  type: "org" | "team" | "repo" | "dev";
  id: string;
  slug: string;
  localOnly?: boolean;
};

/** A document the developer can read, on their list or not, without its text. */
export type ReadableDocument = {
  id: string;
  name: string;
  description: string;
  accessMode: KnowledgeContent["accessMode"];
  versionId: string;
  version: number;
  owner: KnowledgeOwner;
  /** Scopes that list it without owning it. */
  followers: readonly KnowledgeOwner[];
};

/** Who the developer is to the workspace, as owner selectors such as `me` need it. */
export type KnowledgeIdentity = {
  organizationId: string;
  developerId?: string;
};

export type ReadableKnowledge = {
  documents: ReadableDocument[];
  identity: KnowledgeIdentity;
};

/** A document's current content; a repository or local document has no more to say. */
export type KnowledgeDocument = {
  id: string;
  version: { id: string; content: KnowledgeContent };
};

const repoDocument = (doc: RepoKnowledge): ReadableDocument => ({
  id: doc.id,
  name: doc.content.name,
  description: doc.content.description,
  accessMode: doc.content.accessMode,
  versionId: doc.version,
  version: 0,
  owner: {
    type: doc.owner.type,
    id: doc.owner.id,
    slug: doc.owner.slug,
    localOnly: doc.owner.localOnly,
  },
  followers: [],
});

const cloudDocument = (
  doc: KnowledgeIndex["documents"][number],
): ReadableDocument => ({
  id: doc.id,
  name: doc.name,
  description: doc.description,
  accessMode: doc.accessMode,
  versionId: doc.versionId,
  version: doc.version,
  owner: doc.owner,
  followers: (doc.follows ?? []).map(({ scope }) => scope),
});

/** Session start must stay fast, so reading knowledge never contacts the Git host. */
const repoSource = (settings: Settings | null, runtime: RuntimeContext) =>
  settings ? openRepoSource(settings, runtime, { refresh: "none" }) : undefined;

async function sharedKnowledge(
  settings: Settings | null,
  runtime: RuntimeContext,
  name: string | undefined,
): Promise<ReadableKnowledge> {
  const repo = await repoSource(settings, runtime)?.model();
  if (repo) {
    return {
      documents: repo.knowledge.map(repoDocument),
      identity: { organizationId: repo.organizationId },
    };
  }

  const conn = await connection(runtime);

  const documents = await allPages(async (cursor) => {
    const page: KnowledgeIndex = await parsed(
      knowledgeIndexSchema,
      apiClient(conn.server, runtime).GET("/v1/knowledge", {
        params: { query: { limit: PAGE_SIZE, cursor, name } },
      }),
    );

    return { items: page.documents, nextCursor: page.nextCursor };
  });

  return { documents: documents.map(cloudDocument), identity: conn };
}

/** The local folder's documents, without those a finished move replaced. */
async function localKnowledge(
  settings: Settings | null,
  shared: readonly ReadableDocument[],
  runtime: RuntimeContext,
) {
  const overlay = settings && localOverlay(settings, runtime);
  if (!overlay) {
    return [];
  }

  const { knowledge } = await activeLocal(
    overlay,
    shared.map((doc) => ({ kind: "knowledge", ...doc })),
  );

  return knowledge;
}

/**
 * Every document the developer can read. `name` spares the server from listing
 * the others; one that predates the parameter lists them all, so callers still
 * compare names.
 */
export async function readableKnowledge(
  runtime: RuntimeContext,
  { name }: { name?: string } = {},
): Promise<ReadableKnowledge> {
  const settings = await readSettings(runtime.home);
  const shared = await sharedKnowledge(settings, runtime, name);
  const local = await localKnowledge(settings, shared.documents, runtime);

  return {
    ...shared,
    documents: [...shared.documents, ...local.map(repoDocument)],
  };
}

/** The local folder's documents alone, for when the shared workspace can't be reached. */
export async function readableLocalKnowledge(
  runtime: RuntimeContext,
): Promise<ReadableDocument[]> {
  const settings = await readSettings(runtime.home);

  return (await localKnowledge(settings, [], runtime)).map(repoDocument);
}

/** Reads one document's current text by its ID. */
export async function knowledgeDocument(
  id: string,
  runtime: RuntimeContext,
): Promise<KnowledgeDocument> {
  const settings = await readSettings(runtime.home);
  const repo = await repoSource(settings, runtime)?.model();
  const local = await localKnowledge(settings, [], runtime);
  const doc = [...(repo?.knowledge ?? []), ...local].find((d) => d.id === id);
  if (doc) {
    return { id: doc.id, version: { id: doc.version, content: doc.content } };
  }

  if (repo) {
    throw new CliError(
      "That knowledge document is no longer in the workspace.",
      "barndog knowledge list",
    );
  }

  const conn = await connection(runtime);

  return parsed(
    knowledgeDocumentSchema,
    apiClient(conn.server, runtime).GET("/v1/knowledge/{selector}", {
      params: { path: { selector: id } },
    }),
  );
}
