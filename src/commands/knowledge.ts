import {
  bold,
  clean,
  dim,
  hint,
  json,
  ok,
  OWNER_HELP,
  table,
  warn,
} from "../ui/format.js";
import { pickMany } from "../ui/pick.js";
import { runSelection } from "../ui/selection.js";
import { type Command } from "commander";
import { CliError } from "../errors.js";
import type {
  KnowledgeOverview,
  NamedKnowledge,
} from "../features/knowledge/index.js";
import { defined } from "../shared/lookup.js";
import { type CommandContext } from "./context.js";
import { commandHelpers } from "./helpers.js";
import { chooseOwner } from "./owner.js";

/** When coding tools see a knowledge document. */
function knowledgeListing(listedAtStart: boolean, accessMode: string) {
  if (listedAtStart) {
    return ok("every session");
  }

  return accessMode === "always" ? dim("off") : dim("on demand");
}

const LIST_COMMAND = "barndog knowledge list";

/** The one document a command means, among those its name can mean. */
async function chooseDocument<T extends NamedKnowledge>(
  context: Pick<CommandContext, "mode">,
  { name, candidates, usage }: { name: string; candidates: T[]; usage: string },
): Promise<T> {
  const owner = await chooseOwner(context, { name, candidates, usage });

  return defined(
    candidates.find((doc) => doc.owner === owner),
    "The chosen owner has the document",
  );
}

/** The table `knowledge list` prints, and what to do from there. */
function renderOverview(
  { listed, unlisted }: KnowledgeOverview,
  context: Pick<CommandContext, "write">,
) {
  if (listed.length) {
    for (const line of table(
      listed.map((doc) => [
        bold(clean(doc.name)),
        clean(doc.owner),
        dim(clean(doc.addedBy.join(", "))),
        knowledgeListing(doc.listedAtStart, doc.accessMode),
        dim(clean(doc.description)),
      ]),
      { header: ["Name", "Owner", "Added by", "Listed", "Description"] },
    )) {
      context.write(line);
    }
  } else {
    context.write(dim("No knowledge documents on your list."));
  }

  const tips: [string, string][] = [];
  if (listed.some((doc) => doc.accessMode === "always" && !doc.listedAtStart)) {
    tips.push([
      "barndog knowledge enable",
      "to list these at session start again",
    ]);
  }

  if (listed.length) {
    tips.push(["barndog knowledge get <name>", "to read one"]);
  }

  const removed = unlisted.filter((doc) => doc.removed);
  if (removed.length) {
    tips.push([
      "barndog knowledge install <name>",
      `to bring back one you removed: ${removed.map((doc) => `${clean(doc.name)} (${clean(doc.owner)})`).join(", ")}`,
    ]);
  } else if (unlisted.length) {
    tips.push([
      "barndog knowledge install",
      `to choose from ${unlisted.length} more you can read`,
    ]);
  }

  if (tips.length) {
    context.write("");
  }

  for (const [command, purpose] of tips) {
    context.write(hint(command, "Tip") + dim(`  ${purpose}`));
  }
}

/** `barndog knowledge`: reading shared knowledge and choosing what coding tools find. */
export function registerKnowledge(program: Command, context: CommandContext) {
  const { write } = commandHelpers(context);

  const knowledge = program
    .command("knowledge")
    .description(
      "Read the knowledge your organization, teams, repositories and you share",
    );

  knowledge
    .command("list")
    .description(
      "List the documents your coding tools find, why, and when they see them",
    )
    .option("--always", "Only documents listed at every session start")
    .action(async (options: { always?: boolean }) => {
      const overview = await context.knowledgeOverview();
      const listed = overview.listed.filter(
        (doc) => !options.always || doc.accessMode === "always",
      );

      if (context.mode.json) {
        return context.write(json(listed));
      }

      const problems = await context.knowledgeProblems().catch(() => []);
      for (const problem of problems) {
        context.write(`${warn("!")} ${problem.path}: ${problem.reason}`);
      }

      renderOverview({ ...overview, listed }, context);
    });

  /** The readable documents a name can mean; one has to exist. */
  const named = async (name: string, owner: string | undefined) => {
    const candidates = await context.knowledgeNamed(name, owner);
    if (!candidates.length) {
      throw new CliError(
        `No knowledge document named ${name}${owner ? ` in ${owner}` : ""} that you can read.`,
        LIST_COMMAND,
      );
    }

    return candidates;
  };

  knowledge
    .command("get <name>")
    .description("Print a knowledge document, on your list or not")
    .option("--owner <owner>", OWNER_HELP)
    .action(async (name: string, options: { owner?: string }) => {
      const doc = await chooseDocument(context, {
        name,
        candidates: await named(name, options.owner),
        usage: `barndog knowledge get ${name}`,
      });

      const result = await context.knowledgeDocument(doc.id);
      if (context.mode.json) {
        return context.write(json(result));
      }

      write(result.version.content.markdown, { exact: true });
    });

  const report = (
    documents: readonly NamedKnowledge[],
    done: (label: string) => string,
  ) => {
    if (context.mode.json) {
      return context.write(
        json(documents.map(({ id, name, owner }) => ({ id, name, owner }))),
      );
    }

    for (const doc of documents) {
      context.write(
        `${ok("✔")} ${done(`${bold(clean(doc.name))} ${dim(`(${clean(doc.owner)})`)}`)}`,
      );
    }
  };

  const toChoose = (usage: string) => {
    if (!context.mode.interactive) {
      throw new CliError(
        "Name the document, or run this in a terminal to choose from a list.",
        usage,
      );
    }
  };

  const choice = <T extends NamedKnowledge>(doc: T) => ({
    value: doc,
    name: doc.name,
    columns: [dim(clean(doc.owner)), dim(clean(doc.description))],
  });

  knowledge
    .command("install [name]")
    .description(
      "Put a document on your list, or bring back one you removed; choose from a list when no name is given",
    )
    .option("--owner <owner>", OWNER_HELP)
    .action(async (name: string | undefined, options: { owner?: string }) => {
      const usage = "barndog knowledge install <name>";
      const pick = async () => {
        toChoose(usage);

        return pickMany(
          "Choose documents to put on your list",
          (await context.knowledgeOverview()).unlisted.map(choice),
          { empty: "Every document you can read is already on your list." },
        );
      };

      const documents = name
        ? [
            await chooseDocument(context, {
              name,
              candidates: await named(name, options.owner),
              usage: `barndog knowledge install ${name}`,
            }),
          ]
        : await pick();

      await context.installKnowledge(documents.map((doc) => doc.id));
      report(documents, (label) => `${label} is on your list.`);
    });

  knowledge
    .command("remove [name]")
    .description(
      "Take a document off your list, even when a team you subscribe to includes it",
    )
    .option("--owner <owner>", OWNER_HELP)
    .action(async (name: string | undefined, options: { owner?: string }) => {
      const { listed } = await context.knowledgeOverview();
      const pick = async () => {
        toChoose("barndog knowledge remove <name>");

        return pickMany(
          "Choose documents to take off your list",
          listed.map(choice),
          { empty: "Your list has no documents." },
        );
      };

      const choose = async (wanted: string) => {
        const readable = await named(wanted, options.owner);
        const candidates = listed.filter((doc) =>
          readable.some(({ id }) => id === doc.id),
        );

        if (!candidates.length) {
          throw new CliError(`${wanted} isn't on your list.`, LIST_COMMAND);
        }

        return chooseDocument(context, {
          name: wanted,
          candidates,
          usage: `barndog knowledge remove ${wanted}`,
        });
      };

      const documents = name ? [await choose(name)] : await pick();
      await context.removeKnowledge(documents.map((doc) => doc.id));
      report(documents, (label) => `${label} is off your list.`);
    });

  for (const action of ["enable", "disable"] as const) {
    knowledge
      .command(action)
      .description(
        action === "enable"
          ? "Tell coding tools at session start which knowledge documents exist"
          : "Stop listing knowledge documents at session start",
      )
      .action(async () => {
        await runSelection(context, () =>
          context.setKnowledge(action === "enable"),
        );

        if (context.mode.json) {
          return;
        }

        context.write(
          action === "enable"
            ? `${ok("✔")} Coding tools now see the list of knowledge documents when a session starts.`
            : `${ok("✔")} Knowledge documents are no longer listed at session start.`,
        );
      });
  }
}
