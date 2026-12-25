import type { Command } from "commander";

import { json } from "../ui/format.js";
import {
  chooseRestorable,
  renderRestorable,
  renderRestore,
} from "../ui/restore.js";
import type { CommandContext } from "./context.js";

/** Registers `restore`: put an original back after BarnDog adopted or replaced it. */
export function registerRestore(program: Command, context: CommandContext) {
  const { mode, write } = context;

  program
    .command("restore [name]")
    .description(
      "Put your own Skill, MCP server or Hook back after BarnDog took it over or replaced it",
    )
    .option("--force", "Restore even if BarnDog's copy was edited since")
    .action(async (name: string | undefined, options: { force?: boolean }) => {
      let target = name;
      if (!target) {
        const list = await context.listRestorable();
        if (mode.json) {
          return write(json(list));
        }

        if (!mode.interactive || !list.length) {
          for (const line of renderRestorable(list)) {
            write(line);
          }

          return;
        }

        target = await chooseRestorable(list);
      }

      const result = await context.restoreOriginal({
        name: target,
        force: options.force,
      });

      if (mode.json) {
        return write(json(result));
      }

      for (const line of renderRestore(result)) {
        write(line);
      }
    });
}
