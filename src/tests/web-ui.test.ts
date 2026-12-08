import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommanderError } from "commander";
import { createProgram } from "../program.js";
import { saveSettings, SetupRequiredError } from "../config/settings.js";
import { CliError } from "../errors.js";
import { HTTP_STATUS } from "../shared/constants.js";
import type { UiOptions } from "../ui/web/serve.js";
import { serveUi } from "../ui/web/serve.js";
import { startWebServer, type WebServer } from "../ui/web/server.js";
import type { WebOperations } from "../ui/web/routes.js";
import { testRuntime } from "./runtime.js";

let home: string;
let client: string;
let running: WebServer | undefined;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "barndog-ui-"));
  client = join(home, "client");
  await mkdir(join(client, "assets"), { recursive: true });
  await writeFile(
    join(client, "index.html"),
    "<!doctype html><title>BarnDog</title>",
  );

  await writeFile(join(client, "assets", "app.js"), "console.log(1)");
  await writeFile(join(home, "secret.txt"), "not for the page");
});

afterEach(async () => {
  await running?.close();
  running = undefined;
  await rm(home, { recursive: true, force: true });
});

const sets = { available: [], subscriptions: [], diagnostics: [] };

/** Only the operations a test reaches; the server calls nothing else. */
function operations(overrides: Partial<WebOperations> = {}): WebOperations {
  return {
    runtime: testRuntime(home),
    listSets: async () => sets,
    ...overrides,
  } as unknown as WebOperations;
}

async function start(overrides: Partial<WebOperations> = {}) {
  running = await startWebServer({
    operations: operations(overrides),
    port: 0,
    clientRoot: client,
    token: "test-token",
  });

  return running;
}

type Reply = { status: number; headers: Record<string, unknown>; body: string };

/** node:http rather than fetch, which won't send a Host or Origin of our choosing. */
function send(
  server: WebServer,
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<Reply> {
  const { port } = new URL(server.origin);

  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        method: options.method ?? "GET",
        headers: { host: `127.0.0.1:${port}`, ...options.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );

    req.on("error", reject);
    req.end(options.body);
  });
}

function api(
  server: WebServer,
  route: string,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
  return send(server, `/api/${route}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-barndog-token": server.token,
      origin: server.origin,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/* ---------- Command wiring ---------- */

function program() {
  const calls: UiOptions[] = [];
  const errors: string[] = [];
  const parsed = createProgram({
    write: () => {},
    writeError: (text) => errors.push(text),
    serveUi: async (options) => {
      calls.push(options);
    },
  });

  return { parsed, calls, errors };
}

for (const [args, expected] of [
  [["ui"], { port: 0, browser: true }],
  [["ui", "--no-browser"], { port: 0, browser: false }],
  [["ui", "--port", "4870"], { port: 4870, browser: true }],
] as const) {
  test(`ui passes its options to the server: ${args.join(" ")}`, async () => {
    const f = program();
    await f.parsed.parseAsync([...args], { from: "user" });
    expect(f.calls).toStrictEqual([expected]);
  });
}

for (const args of [
  ["ui", "--port", "0"],
  ["ui", "--port", "web"],
  ["ui", "extra"],
]) {
  test(`ui rejects invalid arguments before starting: ${args.join(" ")}`, async () => {
    const f = program();
    await expect(f.parsed.parseAsync(args, { from: "user" })).rejects.toSatisfy(
      (error) => error instanceof CommanderError && error.exitCode !== 0,
    );

    expect(f.calls).toStrictEqual([]);
  });
}

/* ---------- The page ---------- */

test("the page and its files are served with headers that keep the token on the page", async () => {
  const server = await start();
  expect(server.url).toBe(`${server.origin}/#token=test-token`);

  const page = await send(server, "/");
  expect(page.status).toBe(HTTP_STATUS.ok);
  expect(page.body).toContain("<title>BarnDog</title>");
  expect(page.headers["content-type"]).toMatch(/^text\/html/);
  expect(page.headers["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );

  expect(page.headers["referrer-policy"]).toBe("no-referrer");
  expect(page.headers["access-control-allow-origin"]).toBeUndefined();

  const script = await send(server, "/assets/app.js");
  expect(script.headers["content-type"]).toMatch(/^text\/javascript/);
  expect(script.body).toBe("console.log(1)");

  // Client-side routes get the page; a missing file doesn't.
  expect((await send(server, "/skills")).body).toContain(
    "<title>BarnDog</title>",
  );

  expect((await send(server, "/assets/missing.js")).status).toBe(
    HTTP_STATUS.notFound,
  );
});

test("the page refuses paths outside the client, other hosts and other methods", async () => {
  const server = await start();

  for (const path of [
    "/../secret.txt",
    "/%2e%2e/secret.txt",
    "/assets/..%2F..%2Fsecret.txt",
  ]) {
    const reply = await send(server, path);
    expect(reply.body, path).not.toContain("not for the page");
  }

  // DNS rebinding: a page on attacker.example resolved to 127.0.0.1.
  const rebound = await send(server, "/", {
    headers: { host: "attacker.example:80" },
  });

  expect(rebound.status).toBe(HTTP_STATUS.forbidden);

  const posted = await send(server, "/", { method: "POST" });
  expect(posted.status).toBe(HTTP_STATUS.methodNotAllowed);
});

test("a server without a built client says so", async () => {
  running = await startWebServer({
    operations: operations(),
    port: 0,
    clientRoot: join(home, "nothing-here"),
  });

  const reply = await send(running, "/");
  expect(reply.status).toBe(HTTP_STATUS.notFound);
  expect(running.token).toMatch(/^[\w-]{43}$/);
});

/* ---------- The API ---------- */

test("an API call from the page reaches its operation", async () => {
  const server = await start();
  const reply = await api(server, "listSets");

  expect(reply.status).toBe(HTTP_STATUS.ok);
  expect(reply.headers["cache-control"]).toBe("no-store");
  expect(JSON.parse(reply.body)).toStrictEqual(sets);
});

for (const [name, change, status] of [
  ["without the token", { "x-barndog-token": "" }, HTTP_STATUS.unauthorized],
  [
    "with another run's token",
    { "x-barndog-token": "test-tokem" },
    HTTP_STATUS.unauthorized,
  ],
  [
    "from another site",
    { origin: "https://attacker.example" },
    HTTP_STATUS.forbidden,
  ],
  ["to another host", { host: "attacker.example" }, HTTP_STATUS.forbidden],
  [
    "as a form post",
    { "content-type": "text/plain" },
    HTTP_STATUS.unsupportedMediaType,
  ],
] as const) {
  test(`an API call ${name} is refused before anything runs`, async () => {
    let ran = false;
    const server = await start({
      listSets: async () => {
        ran = true;

        return sets;
      },
    });

    const reply = await api(server, "listSets", {}, change);
    expect(reply.status).toBe(status);
    expect(JSON.parse(reply.body)).toHaveProperty("error.message");
    expect(ran).toBe(false);
  });
}

test("API calls need POST, a known route and a valid body", async () => {
  const server = await start();

  expect((await send(server, "/api/listSets")).status).toBe(
    HTTP_STATUS.methodNotAllowed,
  );

  expect((await api(server, "people")).status).toBe(HTTP_STATUS.notFound);
  expect((await api(server, "constructor")).status).toBe(HTTP_STATUS.notFound);
  expect((await api(server, "previewSet", { origin: 7 })).status).toBe(
    HTTP_STATUS.badRequest,
  );

  const broken = await send(server, "/api/listSets", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-barndog-token": server.token,
    },
    body: "{",
  });

  expect(broken.status).toBe(HTTP_STATUS.badRequest);

  const huge = await api(server, "addMcp", { json: "x".repeat(1_100_000) });
  expect(huge.status).toBe(HTTP_STATUS.payloadTooLarge);
});

test("failures come back shaped like --json errors", async () => {
  const server = await start({
    previewSet: async () => {
      throw new CliError(
        "No scope named team/web is available to you.",
        "barndog sets list",
      );
    },
    listSets: async () => {
      throw new Error("The server sent an invalid page of results");
    },
  });

  const refused = await api(server, "previewSet", { origin: "team/web" });
  expect(refused.status).toBe(HTTP_STATUS.unprocessableContent);
  expect(JSON.parse(refused.body)).toStrictEqual({
    error: {
      message: "No scope named team/web is available to you.",
      fix: "barndog sets list",
    },
  });

  const broken = await api(server, "listSets");
  expect(broken.status).toBe(HTTP_STATUS.internalServerError);
  expect(JSON.parse(broken.body)).toHaveProperty("error.message");
});

/* ---------- barndog ui ---------- */

test("barndog ui needs setup first", async () => {
  await expect(
    serveUi({
      port: 0,
      browser: false,
      operations: operations(),
      write: () => {},
      runtime: testRuntime(home),
      stopped: Promise.resolve(),
    }),
  ).rejects.toBeInstanceOf(SetupRequiredError);
});

test("barndog ui prints its link, then stops", async () => {
  await saveSettings({ harnesses: ["claude"] }, home);
  const lines: string[] = [];

  await serveUi({
    port: 0,
    browser: false,
    operations: operations(),
    write: (line) => lines.push(line),
    runtime: testRuntime(home),
    stopped: Promise.resolve(),
  });

  expect(lines.join("\n")).toMatch(/http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]+/);
  expect(lines.at(-1)).toContain("stopped");
});

test("barndog ui on a port in use says how to choose another", async () => {
  await saveSettings({ harnesses: ["claude"] }, home);
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const { port } = blocker.address() as AddressInfo;

  try {
    await expect(
      serveUi({
        port,
        browser: false,
        operations: operations(),
        write: () => {},
        runtime: testRuntime(home),
        stopped: Promise.resolve(),
      }),
    ).rejects.toSatisfy(
      (error) =>
        error instanceof CliError && error.message.includes(String(port)),
    );
  } finally {
    blocker.close();
  }
});
