/** `barndog ui`: starts the local server, opens the page, and runs until Ctrl+C. */
import { once } from "node:events";
import { styleText } from "node:util";
import type { RuntimeContext } from "../../runtime.js";
import { readSettings, SetupRequiredError } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import { errorCode } from "../../shared/values.js";
import { clashPrompt } from "../../features/environment/sync.js";
import { openBrowser } from "../auth.js";
import { dim } from "../format.js";
import { primary } from "../theme.js";
import type { WebOperations } from "./routes.js";
import { startWebServer } from "./server.js";

/** What `barndog ui` was asked for. */
export type UiOptions = { port: number; browser: boolean };

/** Node's code for a port another program already listens on. */
const ADDRESS_IN_USE = "EADDRINUSE";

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

  // Nobody answers the terminal while the page drives syncs: a clash is skipped
  // for that run and reported as an event, which the page offers to resolve.
  clashPrompt.resolver = undefined;
  clashPrompt.foreign = undefined;

  const server = await startWebServer({
    operations: options.operations,
    port: options.port,
  }).catch((error: unknown) => {
    if (errorCode(error) === ADDRESS_IN_USE) {
      throw new CliError(
        `Port ${options.port} is already in use.`,
        "barndog ui --port <another port>",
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
