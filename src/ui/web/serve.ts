/** `barndog ui`: starts the local server, opens the page, and runs until Ctrl+C. */
import { once } from "node:events";
import { styleText } from "node:util";
import type { RuntimeContext } from "../../runtime.js";
import { readSettings, SetupRequiredError } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import { errorCode } from "../../shared/values.js";
import { keptValues } from "../../features/environment/kept-values.js";
import { clashPrompt } from "../../features/environment/sync.js";
import { openBrowser } from "../auth.js";
import { dim } from "../format.js";
import { primary } from "../theme.js";
import type { WebOperations } from "./routes.js";
import { startWebServer } from "./server.js";

/** What `barndog ui` was asked for. */
export type UiOptions = { port: number; browser: boolean };

/** Why a port can't be listened on, by Node's error code. */
const portProblems: Partial<Record<string, string>> = {
  EADDRINUSE: "is already in use",
  // On Linux, one below 1024; on Windows, one in a range it keeps for itself.
  EACCES: "is reserved by the system",
};

export async function serveUi(
  options: UiOptions & {
    operations: WebOperations;
    write: (line: string) => void;
    runtime: RuntimeContext;
    /** Resolves when the server should stop; Ctrl+C by default. */
    stopped?: Promise<unknown>;
  },
): Promise<void> {
  if (!(await readSettings(options.runtime.home))) {
    throw new SetupRequiredError();
  }

  // Nobody answers the terminal while the page drives syncs: a clash, with
  // another asset of BarnDog's or the developer's own, is skipped for that run
  // and reported as an event, which the page offers to resolve.
  clashPrompt.resolver = undefined;
  clashPrompt.foreign = undefined;

  // The first read converts a file an older BarnDog wrote; two of the page's
  // requests would otherwise both try at once, and one would be refused.
  await keptValues(options.runtime);

  const server = await startWebServer({
    operations: options.operations,
    port: options.port,
  }).catch((error: unknown) => {
    const problem = portProblems[errorCode(error) ?? ""];
    if (problem) {
      throw new CliError(
        `Port ${options.port} ${problem}.`,
        "barndog ui --port <another port>",
        { cause: error },
      );
    }

    throw error;
  });

  options.write(
    `${primary(styleText("bold", "BarnDog UI"))} is running at ${styleText("bold", server.url)}`,
  );

  options.write(
    dim(
      "Only this machine can reach it, and only with that link. Press Ctrl+C to stop.",
    ),
  );

  if (options.browser) {
    await openBrowser(server.url).catch(() =>
      options.write(dim("Couldn't open a browser; open the link above.")),
    );
  }

  await (options.stopped ?? once(process, "SIGINT"));
  await server.close();
  options.write(dim("BarnDog UI stopped."));
}
