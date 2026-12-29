import { Option, type Command } from "commander";
import { resolve } from "node:path";
import type { CommandContext } from "./context.js";
import { renderSyncOutput } from "../ui/output.js";
import { json } from "../ui/format.js";
import { markShown, saveForLater } from "../features/environment/notices.js";
import { autoSync } from "../features/environment/auto-sync.js";

export function registerSync(program: Command, context: CommandContext): void {
  program
    .command("sync")
    .description(
      "Apply your selection to every coding tool: install, update and remove Skills, MCP servers, Hooks and knowledge",
    )
    .option("--dry-run", "Show what would change without changing anything")
    .option(
      "-v, --verbose",
      "Also list what is already up to date, including BarnDog's own entries",
    )
    .option("--config <path>", "Use an explicit configuration file once")
    .addOption(
      new Option(
        "--auto",
        "Quiet background sync used at session start",
      ).conflicts(["dryRun", "verbose", "config"]),
    )
    .action(
      async (options: {
        config?: string;
        dryRun?: boolean;
        verbose?: boolean;
        auto?: boolean;
      }) => {
        // Runs detached at session start: nobody is watching, so what matters is saved for the next command.
        if (options.auto) {
          await autoSync(async () => {
            const events = await context.synchronize(undefined, {
              refresh: "auto",
              prompt: false,
            });

            await saveForLater(events, context.runtime);
          }, context.runtime).catch(() => undefined);

          return;
        }

        const configPath =
          options.config === undefined
            ? undefined
            : resolve(context.runtime.cwd, options.config);

        const events = await context.synchronize(
          configPath,
          options.dryRun ? { dryRun: true } : undefined,
        );

        // Whoever ran it reads the result now, so it isn't announced again.
        if (!options.dryRun) {
          await markShown(events, context.runtime);
        }

        if (context.mode.json) {
          return context.write(json(events));
        }

        for (const line of renderSyncOutput(events, context.runtime, {
          title: options.dryRun ? "sync --dry-run" : "sync",
          preview: options.dryRun,
          verbose: options.verbose,
        })) {
          context.write(line);
        }
      },
    );
}
