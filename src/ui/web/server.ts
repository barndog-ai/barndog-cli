/**
 * The local HTTP server behind `barndog ui`. It listens on the loopback
 * interface only and serves the built client from `dist/web/` plus one JSON
 * route per operation under `/api/`.
 *
 * A web page in any browser tab can send requests to a loopback port, so every
 * API call must carry the random token this run printed in its URL, a Host
 * header naming this server (which stops DNS rebinding), a JSON content type
 * (which a cross-site form can't send without a CORS preflight, and no CORS
 * headers are ever sent) and, when the browser adds one, this server's Origin.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CliError } from "../../errors.js";
import { SetupRequiredError } from "../../config/settings.js";
import { LoginRequiredError } from "../../features/auth/transport.js";
import { HTTP_STATUS } from "../../shared/constants.js";
import { ifExists, isInside } from "../../shared/files.js";
import { describeError } from "../output.js";
import type { ApiFailure } from "./api.js";
import { handlers, isRouteName, type WebOperations } from "./routes.js";
import { takeTurns } from "./turns.js";

/** The loopback address; never a public interface. */
const LOOPBACK = "127.0.0.1";

/** The header the client sends the run's token in. */
const TOKEN_HEADER = "x-barndog-token";

/** Request bodies are small JSON; a pasted MCP configuration is the largest (1 MiB). */
const MAX_BODY_BYTES = 1_048_576;

/** Random bytes in each run's token: 256 bits, as long as a session key. */
const TOKEN_BYTES = 32;

/** Content types of the files Vite writes (IANA media types). */
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

/**
 * Sent with every response. The page loads only its own scripts, styles,
 * fonts and images, can't be framed, and leaks no URL (with its token) in a
 * Referer header.
 */
const securityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** The built client beside the compiled server: `dist/ui/web/` → `dist/web/`. */
const builtClient = () => fileURLToPath(new URL("../../web/", import.meta.url));

/** A request the server refuses before running anything, with its status. */
class RefusedRequest extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type WebServerOptions = {
  operations: WebOperations;
  /** 0 picks a free port. */
  port: number;
  /** The built client; tests supply their own. */
  clientRoot?: string;
  /** Tests fix the token; each run otherwise makes a new one. */
  token?: string;
};

/** A running server, the URL that opens it with its token, and how to stop it. */
export type WebServer = {
  url: string;
  origin: string;
  token: string;
  close: () => Promise<void>;
};

function send(
  response: ServerResponse,
  status: number,
  body: string | Buffer,
  type: string,
) {
  response.writeHead(status, {
    ...securityHeaders,
    "Content-Type": type,
    "Cache-Control": "no-store",
  });

  response.end(body);
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  send(
    response,
    status,
    JSON.stringify(value),
    "application/json; charset=utf-8",
  );
}

/** A failure the person can fix, as opposed to one inside BarnDog or its server. */
const fixable = (error: unknown) =>
  error instanceof CliError ||
  error instanceof LoginRequiredError ||
  error instanceof SetupRequiredError;

function failure(error: unknown): { status: number; body: ApiFailure } {
  if (error instanceof RefusedRequest) {
    return {
      status: error.status,
      body: { error: { message: error.message } },
    };
  }

  const { message, fix, command } = describeError(error);
  const body: ApiFailure = {
    error: {
      message,
      ...(fix ? { fix } : {}),
      ...(command ? { command } : {}),
    },
  };

  if (error instanceof z.ZodError) {
    return { status: HTTP_STATUS.badRequest, body };
  }

  return {
    status: fixable(error)
      ? HTTP_STATUS.unprocessableContent
      : HTTP_STATUS.internalServerError,
    body,
  };
}

function sameToken(sent: string | string[] | undefined, token: string) {
  if (typeof sent !== "string") {
    return false;
  }

  const a = Buffer.from(sent);
  const b = Buffer.from(token);

  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    // One that's too large is still read to its end: stopping halfway closes
    // the connection, and the page would never get the answer.
    if (size <= MAX_BODY_BYTES) {
      chunks.push(buffer);
    }
  }

  if (size > MAX_BODY_BYTES) {
    throw new RefusedRequest(
      HTTP_STATUS.payloadTooLarge,
      "That's over 1 MiB, more than this page can send. Paste only the part you need.",
    );
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new RefusedRequest(
      HTTP_STATUS.badRequest,
      "The request body isn't valid JSON.",
    );
  }
}

/** Checks everything that proves a request came from this run's own page. */
function assertTrusted(
  request: IncomingMessage,
  expected: { hosts: string[]; origins: string[]; token: string },
) {
  if (!expected.hosts.includes(request.headers.host ?? "")) {
    throw new RefusedRequest(
      HTTP_STATUS.forbidden,
      "This server only answers requests addressed to it.",
    );
  }

  const { origin } = request.headers;
  if (origin !== undefined && !expected.origins.includes(origin)) {
    throw new RefusedRequest(
      HTTP_STATUS.forbidden,
      "Requests from other sites are refused.",
    );
  }

  if (!sameToken(request.headers[TOKEN_HEADER], expected.token)) {
    throw new RefusedRequest(
      HTTP_STATUS.unauthorized,
      "This page's session has ended. Open the link barndog ui printed.",
    );
  }

  const type = request.headers["content-type"] ?? "";
  if (!type.startsWith("application/json")) {
    throw new RefusedRequest(
      HTTP_STATUS.unsupportedMediaType,
      "Requests must send JSON.",
    );
  }
}

/** The path a request names, without its query. `new URL()` would take the `x` of `//x` for a host. */
const requestPath = ({ url = "/" }: IncomingMessage) =>
  url.split("?")[0] ?? "/";

/** The path a URL names, or null when its percent-encoding is broken, as in `/%`. */
function decodedPath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/** A built file, or the app's page for any client-side route, known to the app or not. */
async function staticFile(root: string, pathname: string) {
  const relative = normalize(decodedPath(pathname) ?? "").replace(
    /^[/\\]+/,
    "",
  );

  const path = join(root, relative);
  if (relative && isInside(root, path) && extname(path)) {
    const data = await ifExists(readFile(path)).catch(() => null);
    if (!data) {
      throw new RefusedRequest(HTTP_STATUS.notFound, `No file ${pathname}.`);
    }

    return {
      data,
      type: contentTypes[extname(path)] ?? "application/octet-stream",
    };
  }

  const page = await ifExists(readFile(join(root, "index.html")));
  if (!page) {
    throw new RefusedRequest(
      HTTP_STATUS.notFound,
      "The BarnDog UI isn't built. Run pnpm build.",
    );
  }

  return { data: page, type: contentTypes[".html"] ?? "text/html" };
}

/** Starts the server; resolves once it listens. */
export async function startWebServer(
  options: WebServerOptions,
): Promise<WebServer> {
  const token = options.token ?? randomBytes(TOKEN_BYTES).toString("base64url");
  const root = options.clientRoot ?? builtClient();
  const expected = { hosts: [] as string[], origins: [] as string[], token };
  const inTurn = takeTurns();

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const pathname = requestPath(request);

    if (pathname.startsWith("/api/")) {
      if (request.method !== "POST") {
        throw new RefusedRequest(
          HTTP_STATUS.methodNotAllowed,
          "API routes take POST requests.",
        );
      }

      assertTrusted(request, expected);
      const name = pathname.slice("/api/".length);
      if (!isRouteName(name)) {
        throw new RefusedRequest(HTTP_STATUS.notFound, `No route ${name}.`);
      }

      const body = await readBody(request);
      const result = await inTurn<unknown>(name, () =>
        handlers[name](body, options.operations),
      );

      return sendJson(response, HTTP_STATUS.ok, result);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      throw new RefusedRequest(
        HTTP_STATUS.methodNotAllowed,
        "Only GET requests reach the page.",
      );
    }

    if (!expected.hosts.includes(request.headers.host ?? "")) {
      throw new RefusedRequest(
        HTTP_STATUS.forbidden,
        "This server only answers requests addressed to it.",
      );
    }

    const file = await staticFile(root, pathname);
    send(response, HTTP_STATUS.ok, file.data, file.type);
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      const { status, body } = failure(error);
      sendJson(response, status, body);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, LOOPBACK, () => resolve());
  });

  // The address is only known once listening, when port 0 picked one.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  const { port } = server.address() as AddressInfo;
  expected.hosts.push(`${LOOPBACK}:${port}`, `localhost:${port}`);
  expected.origins.push(
    `http://${LOOPBACK}:${port}`,
    `http://localhost:${port}`,
  );

  const origin = `http://${LOOPBACK}:${port}`;

  return {
    url: `${origin}/#token=${token}`,
    origin,
    token,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
