/** `barndog skills add`: brings Skills from a repository or folder into the local workspace. */
import { CliError } from "../errors.js";
import {
  discoverSkills,
  type SkillCandidate,
} from "../features/imports/discover.js";
import {
  assertNamesFree,
  renamedSkill,
  saveImported,
} from "../features/imports/local.js";
import {
  assertFolderOptions,
  findSource,
  finishMove,
  folderTransfer,
  withSource,
} from "./add-source.js";
import { bold, choiceDescription, dim, ok, warn } from "./format.js";
import {
  finish,
  folderLabel,
  assertDistinctNames,
  notFound,
  onlyChosen,
  type AddContext,
  type Added,
  type AddOptions,
  updateMode,
} from "./add-asset.js";

/**
 * `skills add <url>`: copies Skills from a repository, a harness folder or a
 * plain folder into the local workspace.
 */
export async function addSkills(
  url: string,
  options: AddOptions,
  context: AddContext,
): Promise<Added> {
  const source = await findSource(url, context.runtime);
  const { folder } = source;
  assertFolderOptions("skill", options, folder);
  const saved = await withSource(
    source,
    { allowPrompt: context.interactive },
    context.runtime,
    async (remote) => {
      const { skills, skipped } = discoverSkills(remote);
      for (const skip of skipped) {
        context.write(`${warn("!")} ${skip.path}: ${skip.reason}`);
      }

      if (!skills.length) {
        throw notFound(remote, url, "Skill");
      }

      const repeated = (name: string) =>
        skills.filter((s) => s.name === name).length > 1;

      const distinctName = (s: SkillCandidate) =>
        repeated(s.name) ? `${s.name} (${folderLabel(s.root)})` : s.name;

      let chosen = skills;
      const { only } = options;
      if (only?.length) {
        chosen = onlyChosen(skills, only, { url, kind: "skill" });
      } else if (skills.length > 1 && !options.all) {
        if (!context.interactive) {
          throw new CliError(
            `${url} has ${skills.length} Skills: ${skills.map(distinctName).join(", ")}.`,
            "barndog skills add <url> --only <name or folder>",
          );
        }

        const picked = await context.prompts.chooseMany(
          "Which Skills do you want?",
          skills.map((s) => ({
            name: `${s.name}  ${dim(folderLabel(s.root))}`,
            value: s.root,
            short: distinctName(s),
            description: choiceDescription(`Description: ${s.description}`),
          })),
        );

        chosen = skills.filter((s) => picked.includes(s.root));
      }

      if (!chosen.length) {
        throw new CliError("No Skills were chosen, so nothing was added.");
      }

      assertDistinctNames(chosen, { url, kind: "skill" });
      if (options.as && chosen.length !== 1) {
        throw new CliError("--as renames one Skill, so choose exactly one.");
      }

      const transfer = folder
        ? await folderTransfer(chosen.length, options, context)
        : null;

      const mode = folder ? "fork" : await updateMode(options, context);
      const added = chosen.map((skill) => options.as ?? skill.name);
      const notes: string[] = [];
      await assertNamesFree("skill", added, context.runtime);
      for (const skill of chosen) {
        const name = options.as ?? skill.name;
        await saveImported(
          {
            kind: "skill",
            name,
            entries: renamedSkill(skill, name),
            mode,
            remote,
            root: skill.root,
          },
          context.runtime,
        );

        if (folder && transfer === "move") {
          const { root, entries } = skill;
          notes.push(
            ...(await finishMove({ name, folder, root, entries }, context)),
          );
        } else {
          context.write(`${ok("✔")} Added ${bold(name)}`);
        }
      }

      return { added, notes };
    },
  );

  return { ...saved, events: await finish(context) };
}
