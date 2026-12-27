import { createServer, type ServerResponse } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { contextSchema, ApiError } from "@barndog-ai/api-contract";
import { expect, test, type TestContext } from "vitest";
import { updateCredentials } from "../features/auth/credentials.js";
import { login } from "../features/auth/session.js";
import {
  LoginRequiredError,
  serverFetch,
  apiClient,
} from "../features/auth/transport.js";
import { saveSettings, type Settings } from "../config/settings.js";
import type { RuntimeContext } from "../runtime.js";
import { CliError } from "../errors.js";
import { HTTP_STATUS } from "../shared/constants.js";
import { renderError } from "../ui/output.js";
import { runLogin } from "../ui/auth.js";
import { sample } from "./sample.js";
import { testRuntime } from "./runtime.js";

const OTHER = "https://other.example.test";
const TOKEN = "t".repeat(43);
const HOUR = 3600000;

type Reply = (response: ServerResponse, path: string) => void;

const html: Reply = (response) => {
  response.writeHead(HTTP_STATUS.notFound, { "Content-Type": "text/html" });
  response.end("<!DOCTYPE html><title>Not here</title>");
};

/** A temporary home and a local server whose every answer comes from `reply`. */
async function serving(t: TestContext, reply: Reply) {
  const home = await mkdtemp(join(tmpdir(), "barndog-sign-in-errors-"));
  t.onTestFinished(() => rm(home, { recursive: true, force: true }));

  const server = createServer((request, response) =>
    reply(response, request.url ?? ""),
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.onTestFinished(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The test server has no port");
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    runtime: testRuntime(home),
  };
}

async function saveSession(
  runtime: RuntimeContext,
  server: string,
  expiresIn = HOUR,
) {
  await updateCredentials(runtime, (credentials) => {
    credentials.servers[server] = {
      token: TOKEN,
      expiresAt: new Date(Date.now() + expiresIn).toISOString(),
      context: sample(contextSchema),
    };
  });
}

test("a missing session names the server and the servers this machine is signed in to", async (t) => {
  const { origin, runtime } = await serving(t, html);
  await saveSession(runtime, OTHER);
  await saveSession(runtime, "https://expired.example.test", -HOUR);

  const error = await serverFetch(
    origin,
    runtime,
  )(`${origin}/v1/context`).then(
    () => undefined,
    (caught: unknown) => caught,
  );

  expect(error).toBeInstanceOf(LoginRequiredError);
  expect(error).toMatchObject({
    server: origin,
    signedInTo: [OTHER],
    message: `You're not signed in to ${origin}; you're signed in to ${OTHER}.`,
    fix: `barndog login --server ${origin}`,
  });

  expect(stripVTControlCharacters(renderError(error))).toBe(
    `✖ You're not signed in to ${origin}; you're signed in to ${OTHER}.\n  Fix: barndog login --server ${origin}`,
  );
});

test("an expired session and one the server refuses both say the sign-in ended", async (t) => {
  const { origin, runtime } = await serving(t, (response) => {
    response.writeHead(HTTP_STATUS.unauthorized, {
      "Content-Type": "application/json",
    });

    response.end(JSON.stringify({ code: "UNAUTHORIZED", message: "no" }));
  });

  await saveSession(runtime, origin, -HOUR);
  await expect(
    serverFetch(origin, runtime)(`${origin}/v1/context`),
  ).rejects.toMatchObject({
    message: `Your sign-in to ${origin} has ended.`,
    fix: `barndog login --server ${origin}`,
  });

  await saveSession(runtime, origin);
  await expect(
    serverFetch(origin, runtime)(`${origin}/v1/context`),
  ).rejects.toMatchObject({
    message: `Your sign-in to ${origin} has ended.`,
  });
});

test("without a known server the sign-in error asks for a plain login", () => {
  const error = new LoginRequiredError();

  expect(error.message).toBe("You're not signed in.");
  expect(error.fix).toBe("barndog login");
});

for (const status of [HTTP_STATUS.notFound, HTTP_STATUS.methodNotAllowed]) {
  test(`a ${status} web page instead of the API says the address isn't a BarnDog server`, async (t) => {
    const { origin, runtime } = await serving(t, (response) => {
      response.writeHead(status, { "Content-Type": "text/html" });
      response.end("<!DOCTYPE html>");
    });

    await expect(
      login({ server: origin, runtime, verification: async () => {} }),
    ).rejects.toSatisfy(
      (error: CliError) =>
        error instanceof CliError &&
        error.message ===
          `${origin} doesn't look like a BarnDog server: it has no BarnDog API.` &&
        error.hint ===
          "Use the server address your workspace's CLI setup command shows",
    );
  });
}

test("a BarnDog server's own JSON 404 stays the server's answer", async (t) => {
  const { origin, runtime } = await serving(t, (response) => {
    response.writeHead(HTTP_STATUS.notFound, {
      "Content-Type": "application/json; charset=utf-8",
    });

    response.end(JSON.stringify({ code: "NOT_FOUND", message: "Cannot GET" }));
  });

  await saveSession(runtime, origin);
  await expect(
    apiClient(origin, runtime).GET("/v1/context"),
  ).rejects.toBeInstanceOf(ApiError);
});

/** Who the fake server says signed in. */
const account = sample(contextSchema);

/** Signs in through `runLogin` against a fake server and returns what it printed. */
async function signedInOutput(
  t: TestContext,
  settings: Settings | ((origin: string) => Settings) | undefined,
  options: { duringSetup?: boolean } = {},
) {
  const { origin, runtime } = await serving(t, (response, path) => {
    response.setHeader("Content-Type", "application/json");
    if (path === "/v1/auth/cli/start") {
      response.statusCode = 201;
      response.end(
        JSON.stringify({
          pollingToken: "p".repeat(43),
          userCode: "TEST-CODE",
          verificationUri: "https://example.test/device",
          verificationUriComplete: "https://example.test/device?code=TEST-CODE",
          expiresAt: new Date(Date.now() + HOUR).toISOString(),
          interval: 0.001,
        }),
      );

      return;
    }

    response.end(
      JSON.stringify({
        status: "complete",
        token: TOKEN,
        expiresAt: new Date(Date.now() + HOUR).toISOString(),
        context: account,
      }),
    );
  });

  if (settings) {
    await saveSettings(
      typeof settings === "function" ? settings(origin) : settings,
      runtime.home,
    );
  }

  const lines: string[] = [];
  await runLogin(
    { server: origin, browser: false, runtime, force: true, ...options },
    (line) => lines.push(stripVTControlCharacters(line)),
  );

  return { origin, next: lines.at(-1) };
}

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

test("after signing in, a Git machine is pointed at migrate rather than init", async (t) => {
  const { next } = await signedInOutput(t, {
    harnesses: [],
    gitWorkspace: {
      workspaceId: WORKSPACE_ID,
      url: "https://example.test/repo",
      branch: "main",
    },
  });

  expect(next).toBe("Next: barndog migrate --dry-run");
});

test("after signing in, a local-folder machine is pointed at local move", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "barndog-sign-in-folder-"));
  t.onTestFinished(() => rm(home, { recursive: true, force: true }));
  const { origin, next } = await signedInOutput(t, {
    harnesses: [],
    localWorkspace: { workspaceId: WORKSPACE_ID, path: home },
  });

  expect(next).toBe(
    `Next: barndog local move <name> --to <origin> --server ${origin}`,
  );
});

test("after signing in, a machine with no setup is pointed at init", async (t) => {
  const { next } = await signedInOutput(t, undefined);

  expect(next).toBe("Next: barndog init");
});

type SavedConnection = NonNullable<Settings["connection"]>;

/** A machine set up with the account that signs in, apart from `changes`. */
const connectedTo = (
  server: string,
  changes: Partial<SavedConnection> = {},
): Settings => ({
  harnesses: [],
  connection: {
    server,
    organizationId: account.organization.id,
    developerId: account.developer.id,
    ...changes,
  },
});

test("after signing in, a machine already set up with that account is pointed at status", async (t) => {
  const { next } = await signedInOutput(t, connectedTo);

  expect(next).toBe("Next: barndog status");
});

const OTHER_ID = "99999999-9999-4999-8999-999999999999";

for (const [what, changes] of [
  ["server", { server: OTHER }],
  ["organization", { organizationId: OTHER_ID }],
  ["developer", { developerId: OTHER_ID }],
] as const) {
  test(`after signing in, a machine set up with another ${what} is pointed at init`, async (t) => {
    const { next } = await signedInOutput(t, (origin) =>
      connectedTo(origin, changes),
    );

    expect(next).toBe("Next: barndog init");
  });
}

test("signing in during setup suggests no next command", async (t) => {
  const { next } = await signedInOutput(t, undefined, { duringSetup: true });

  expect(next).toMatch(/^✔ Signed in as /);
});
