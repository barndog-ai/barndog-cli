import type { RuntimeContext } from "../../runtime.js";
import { z } from "zod";
import {
  knowledgeDocumentSchema,
  knowledgeIndexSchema,
  type KnowledgeContent,
} from "@barndog-ai/api-contract";
import { connection } from "../server/connection.js";
import { parsed } from "../server/client.js";
import { openRepoSource } from "../workspace/workspace-source.js";
import { activeLocal, localOverlay } from "../workspace/overlay.js";
import { readSettings, type Settings } from "../../config/settings.js";
import { selectionState } from "../../config/environment.js";
import { CliError } from "../../errors.js";
import type { InvalidKnowledge, RepoKnowledge } from "../workspace/format.js";
import { allPages, PAGE_SIZE } from "../server/pages.js";
import { apiClient } from "../auth/transport.js";
import { ownerLabel } from "../server/owner.js";

type KnowledgeIndex = z.infer<typeof knowledgeIndexSchema>;

/** A knowledge document's name and description, without its content. */
type KnowledgeSummary = KnowledgeIndex["documents"][number];

export type KnowledgeListing = Omit<KnowledgeSummary, "owner"> & {
  /** Whether session start lists it: an `always` document while listing is on. */
  listedAtStart: boolean;
  /** Who owns it, as commands name scopes: `org`, `team/<slug>`, `local`… */
  owner: string;
};

/** A document's current content; a repository or local document has no more to say. */
export type KnowledgeDocument = {
  id: string;
  version: { id: string; content: KnowledgeContent };
};

/**
 * The team and repository scopes this machine subscribes to. Their knowledge
 * is listed with the organization's and the developer's own; a disabled
 * subscription lists nothing.
 */
function subscribedScopes(settings: Settings | undefined) {
  return settings
    ? selectionState(settings)
        .subscriptions.filter(
          (subscription) =>
            subscription.enabled && subscription.scope.type !== "org",
        )
        .map((subscription) => subscription.scope)
    : [];
}

/** A workspace document as Cloud lists it. */
const summary = (doc: RepoKnowledge): KnowledgeSummary => ({
  id: doc.id,
  name: doc.content.name,
  description: doc.content.description,
  tags: doc.content.tags,
  accessMode: doc.content.accessMode,
  owner: { type: doc.owner.type, id: doc.owner.id, slug: doc.owner.slug },
  versionId: doc.version,
  version: 0,
});

/** Session start must stay fast, so reading knowledge never contacts the Git host. */
async function repoKnowledge(runtime: RuntimeContext) {
  const { home } = runtime;

  const settings = await readSettings(home);
  const repo =
    settings && openRepoSource(settings, runtime, { refresh: "none" });

  return repo ? (await repo.model()).knowledge : undefined;
}

async function sharedKnowledge(
  runtime: RuntimeContext,
  always: boolean,
): Promise<KnowledgeSummary[]> {
  const settings = await readSettings(runtime.home);
  const subscribed = subscribedScopes(settings ?? undefined);
  const local = await repoKnowledge(runtime);
  if (local) {
    return local
      .filter(
        (doc) =>
          (doc.owner.type === "org" ||
            subscribed.some((scope) => scope.id === doc.owner.id)) &&
          (!always || doc.content.accessMode === "always"),
      )
      .map(summary);
  }

  const conn = await connection(runtime);
  const owner = [
    "org",
    ...subscribed.map((scope) => `${scope.type}:${scope.id}`),
    `dev:${conn.developerId}`,
  ];

  return allPages(async (cursor) => {
    const page: KnowledgeIndex = await parsed(
      knowledgeIndexSchema,
      apiClient(conn.server, runtime).GET("/v1/knowledge", {
        params: {
          query: {
            limit: PAGE_SIZE,
            cursor,
            owner,
            ...(always ? { accessMode: "always" as const } : {}),
          },
        },
      }),
    );

    return { items: page.documents, nextCursor: page.nextCursor };
  });
}

async function sharedDocument(
  name: string,
  runtime: RuntimeContext,
): Promise<KnowledgeDocument> {
  const local = await repoKnowledge(runtime);
  if (local) {
    const doc = local.find((d) => d.content.name === name);
    if (!doc) {
      throw new CliError(
        `No knowledge document named ${name}.`,
        "barndog knowledge list",
      );
    }

    return { id: doc.id, version: { id: doc.version, content: doc.content } };
  }

  const conn = await connection(runtime);

  return parsed(
    knowledgeDocumentSchema,
    apiClient(conn.server, runtime).GET("/v1/knowledge/{selector}", {
      params: { path: { selector: name } },
    }),
  );
}

async function keptLocal(runtime: RuntimeContext, shared: KnowledgeSummary[]) {
  const { home } = runtime;

  const settings = await readSettings(home);
  const overlay = settings && localOverlay(settings, runtime);
  if (!overlay) {
    return [];
  }

  return (
    await activeLocal(
      overlay,
      shared.map((doc) => ({ kind: "knowledge", name: doc.name })),
    )
  ).knowledge;
}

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
 * Lists shared and retained local knowledge, optionally restricting to always-
 * access documents, and marks session-start visibility.
 */
export async function knowledgeList(
  always = false,
  runtime: RuntimeContext,
): Promise<KnowledgeListing[]> {
  const { home } = runtime;

  const settings = await readSettings(home);
  const listing = settings?.knowledge !== false;
  const shared = await sharedKnowledge(runtime, always);
  const local = (await keptLocal(runtime, shared))
    .filter((doc) => !always || doc.content.accessMode === "always")
    .map(summary);

  return [
    ...shared.map((doc) => ({ ...doc, owner: ownerLabel(doc.owner) })),
    ...local.map((doc) => ({ ...doc, owner: "local" })),
  ].map((doc) => ({
    ...doc,
    listedAtStart: listing && doc.accessMode === "always",
  }));
}

/**
 * Retrieves shared knowledge by name, falling back to a retained local document
 * if the shared lookup fails.
 */
export async function knowledgeGet(
  name: string,
  runtime: RuntimeContext,
): Promise<KnowledgeDocument> {
  try {
    return await sharedDocument(name, runtime);
  } catch (error) {
    const doc = (await keptLocal(runtime, [])).find(
      (d) => d.content.name === name,
    );

    if (!doc) {
      throw error;
    }

    return { id: doc.id, version: { id: doc.version, content: doc.content } };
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
 * descriptions; no documents produce an empty string.
 */
export function knowledgeIndexText(documents: KnowledgeListing[]) {
  if (!documents.length) {
    return "";
  }

  return [
    "Available knowledge (retrieve full content with barndog knowledge get <name>):",
    ...documents.map((d) => `- ${d.name}: ${oneLine(d.description)}`),
  ].join("\n");
}
