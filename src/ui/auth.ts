import type { RuntimeContext } from "../runtime.js";
import open from "open";
import {
  login,
  logout,
  authStatus,
  type AuthStatus,
  configuredServer,
} from "../features/auth/session.js";
import { readCredentials } from "../features/auth/credentials.js";
import { readSettings } from "../config/settings.js";
import { LoginRequiredError } from "../features/auth/transport.js";
import { CliError } from "../errors.js";
import { promptServer } from "./connection.js";
import { interactiveTerminal } from "./pick.js";
import {
  bad,
  bold,
  dim,
  fields,
  heading,
  hint,
  humanize,
  json,
  ok,
  warn,
} from "./format.js";

/** Opens `url` in the default browser; rejects when no browser could be started. */
export async function openBrowser(url: string): Promise<void> {
  await open(url);
}

export type Output = {
  write: (message: string) => void;
  json?: boolean;
};

function describeIdentity(context: {
  developer: { name: string; slug: string; role: string };
  organization: { name: string; slug: string };
}) {
  return `${bold(context.developer.name)} ${dim(`@${context.developer.slug}`)} · ${context.organization.name}`;
}

/**
 * What to run after signing in. A machine already set up with this server and
 * account is ready to use; `init` switches one set up with another. One on a
 * Git repo or local folder signed in to move its assets there; `init` would set
 * it up from scratch instead.
 */
async function nextStep(
  { server, context }: AuthStatus,
  runtime: RuntimeContext,
) {
  const settings = await readSettings(runtime.home).catch(() => null);
  const connection = settings?.connection;
  if (connection) {
    const sameAccount =
      connection.server === server &&
      connection.organizationId === context.organization.id &&
      connection.developerId === context.developer.id;

    return sameAccount ? "barndog status" : "barndog init";
  }

  if (settings?.gitWorkspace) {
    // Signing in made it the server `migrate` defaults to.
    return "barndog migrate --dry-run";
  }

  if (settings?.localWorkspace) {
    return `barndog local move <name> --to <origin> --server ${server}`;
  }

  return "barndog init";
}

/**
 * Runs interactive device login, optionally opens a browser and saves
 * credentials; reports an existing session unless forced.
 */
export async function runLogin(
  options: {
    server?: string;
    browser: boolean;
    runtime: RuntimeContext;
    force?: boolean;
    /** Whether a missing server may be asked for; false under `--no-interactive` or `CI`. */
    interactive?: boolean;
    /** Setup carries on by itself after signing in, so it suggests no next command. */
    duringSetup?: boolean;
  },
  write: (message: string) => void,
) {
  const server =
    options.server ??
    (await configuredServer(options.runtime)) ??
    ((options.interactive ?? interactiveTerminal())
      ? await promptServer()
      : undefined);

  if (server && !options.force) {
    const current = await authStatus(options.runtime, server).catch((error) => {
      if (error instanceof LoginRequiredError) {
        return undefined;
      }

      throw error;
    });

    if (current) {
      write(
        `${ok("✔")} Already signed in as ${describeIdentity(current.context)}`,
      );

      write(dim(`  ${current.server}`));
      write("");
      write(
        hint("barndog logout", "Tip") +
          dim(
            "  to switch accounts, or barndog login --force to sign in again",
          ),
      );

      return;
    }
  }

  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  try {
    const result = await login({
      server,
      runtime: options.runtime,
      signal: controller.signal,
      verification: async (details) => {
        write(`\n${heading("sign-in")}\n`);
        write(`Verification code: ${bold(details.userCode)}`);
        write(`Open ${details.url} and confirm this code.`);
        if (options.browser) {
          await openBrowser(details.browserUrl).catch(() =>
            write("Open the verification URL above to continue."),
          );
        }
      },
    });

    write("");
    write(`${ok("✔")} Signed in as ${describeIdentity(result.context)}`);
    if (!options.duringSetup) {
      write(hint(await nextStep(result, options.runtime)));
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new CliError("Sign-in cancelled.", "barndog login", {
        cause: error,
      });
    }

    if (
      error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError")
    ) {
      throw new CliError(
        "Sign-in expired before it was confirmed.",
        "barndog login",
        {
          cause: error,
        },
      );
    }

    throw error;
  } finally {
    process.removeListener("SIGINT", cancel);
  }
}

/**
 * Revokes the current session and removes local credentials, reporting whether
 * remote revocation was confirmed.
 */
export async function runLogout(
  write: (message: string) => void,
  runtime: RuntimeContext,
) {
  const result = await logout(runtime);
  write(
    result.revoked
      ? `${ok("✔")} Signed out of ${result.server}.`
      : `${warn("!")} Removed the local credential, but ${result.server} did not confirm the session was revoked.`,
  );
}

/**
 * Fetches and writes authentication status in JSON or terminal form; signed-out
 * status sets process.exitCode to 1.
 */
export async function showAuthStatus(
  output: Output,
  runtime: RuntimeContext,
): Promise<void> {
  const { write } = output;
  let result: AuthStatus;
  try {
    result = await authStatus(runtime);
  } catch (error) {
    if (!(error instanceof LoginRequiredError)) {
      throw error;
    }

    const server = await configuredServer(runtime).catch(() => undefined);
    if (output.json) {
      write(json({ signedIn: false, server: server ?? null }));
    } else {
      write(`${bad("✖")} Not signed in${server ? ` to ${server}` : ""}.`);
      write(`  ${hint(server ? "barndog login" : "barndog init", "Fix")}`);
    }

    process.exitCode = 1;

    return;
  }

  const credential = (await readCredentials(runtime)).servers[result.server];
  if (output.json) {
    write(
      json({
        signedIn: true,
        server: result.server,
        expiresAt: credential?.expiresAt ?? null,
        ...result.context,
      }),
    );

    return;
  }

  const { developer, organization } = result.context;
  write(`${ok("✔")} Signed in`);
  write("");
  for (const line of fields([
    ["Name", developer.name],
    ["Handle", `@${developer.slug}`],
    [
      "Organization",
      organization.slug === organization.name
        ? organization.name
        : `${organization.name} ${dim(`(${organization.slug})`)}`,
    ],
    ["Role", humanize(developer.role)],
    ["Workspace", result.server],
    [
      "Session",
      credential
        ? `expires ${new Date(credential.expiresAt).toLocaleString()}`
        : undefined,
    ],
  ])) {
    write(line);
  }
}
