import type { Command } from "commander";
import type { CommandContext } from "./context.js";
import { positiveInteger } from "../ui/options.js";

/** `barndog ui`: manage this machine's Skills, MCP servers and Hooks in a browser. */
export function registerUi(program: Command, context: CommandContext): void {
  program
    .command("ui")
    .description(
      "Open a local web page to manage this machine's Skills, MCP servers, Hooks, sets and coding tools",
    )
    .option(
      "--port <number>",
      "Listen on this port instead of a free one",
      positiveInteger,
    )
    .option("--no-browser", "Print the link without opening a browser")
    .action((options: { port?: number; browser: boolean }) =>
      context.serveUi({ port: options.port ?? 0, browser: options.browser }),
    );
}
