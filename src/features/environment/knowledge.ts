import type { RuntimeContext } from "../../runtime.js";
import {
  readSettings,
  saveSettings,
  SetupRequiredError,
  type KnowledgeChoices,
} from "../../config/settings.js";
import { suppliedBy } from "../knowledge/index.js";
import { readableKnowledge } from "../knowledge/documents.js";
import { locked } from "./transaction.js";

/**
 * Changes which documents are on this developer's list. Choices are saved by
 * ID, so a renamed document keeps them. Nothing syncs: a session start and
 * `knowledge list` read the list as it is then.
 */
function changeChoices(
  runtime: RuntimeContext,
  change: (
    choices: KnowledgeChoices,
  ) => Promise<KnowledgeChoices> | KnowledgeChoices,
): Promise<void> {
  return locked(runtime, async () => {
    const settings = await readSettings(runtime.home);
    if (!settings) {
      throw new SetupRequiredError();
    }

    await saveSettings(
      {
        ...settings,
        knowledgeDocuments: await change(
          settings.knowledgeDocuments ?? { installed: [], removed: [] },
        ),
      },
      runtime.home,
    );
  });
}

const without = (ids: readonly string[], dropped: readonly string[]) =>
  ids.filter((id) => !dropped.includes(id));

/** Puts documents on the list, whatever else does or doesn't. */
export async function installKnowledge(
  ids: readonly string[],
  runtime: RuntimeContext,
): Promise<void> {
  if (!ids.length) {
    return;
  }

  await changeChoices(runtime, ({ installed, removed }) => ({
    installed: [...new Set([...installed, ...ids])],
    removed: without(removed, ids),
  }));
}

/**
 * Takes documents off the list. One that the organization or a subscription
 * supplies is remembered as removed; for the others, forgetting that they were
 * installed is enough.
 */
export function removeKnowledge(
  ids: readonly string[],
  runtime: RuntimeContext,
): Promise<void> {
  return changeChoices(runtime, async ({ installed, removed }) => {
    const settings = await readSettings(runtime.home);
    const { documents, identity } = await readableKnowledge(runtime);

    const supplied = documents
      .filter(
        (doc) =>
          ids.includes(doc.id) && suppliedBy(doc, settings, identity).length,
      )
      .map((doc) => doc.id);

    return {
      installed: without(installed, ids),
      removed: [...new Set([...removed, ...supplied])],
    };
  });
}
