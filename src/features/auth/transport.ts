import type { RuntimeContext } from "../../runtime.js";
import {
  HTTP_HEADER,
  HTTP_STATUS,
  JSON_MEDIA_TYPE,
} from "../../shared/constants.js";

import { createApiClient } from "@barndog-ai/api-contract";
import { readCredentials } from "./credentials.js";
import { CliError } from "../../errors.js";

/** CLI policy: stop an API request after thirty seconds. */
const API_REQUEST_TIMEOUT_MS = 30000;

/**
 * The request never got an HTTP response: DNS, refused connection, TLS, or the
 * thirty-second timeout. Fetch reports these as a `TypeError` or a
 * `TimeoutError`; this names them once, at the one place the CLI calls the API.
 */
class ServerUnreachableError extends CliError {
  constructor(server: string, options?: ErrorOptions) {
    super(
      `Can't reach the BarnDog server at ${server}. Check your connection and that the server is running.`,
      "barndog doctor",
      options,
    );

    this.name = "ServerUnreachableError";
  }
}

/**
 * The server answered a route every BarnDog server has with a page that isn't
 * JSON, as a website or the web app's static host does.
 */
class NotBarnDogServerError extends CliError {
  constructor(server: string) {
    super(
      `${server} doesn't look like a BarnDog server: it has no BarnDog API.`,
      "Use the server address your workspace's CLI setup command shows",
    );

    this.name = "NotBarnDogServerError";
  }
}

/** Why a request needs a sign-in: no session for the server, or one that ended. */
type LoginProblem = "missing" | "ended";

/**
 * What a sign-in error knows: the server that needs one, when known, and the
 * other servers this machine has a current session on.
 */
type LoginRequiredDetails = {
  server?: string;
  signedInTo?: readonly string[];
  problem?: LoginProblem;
};

export class LoginRequiredError extends Error {
  readonly server: string | undefined;
  readonly signedInTo: readonly string[];
  /** The command that signs in, naming the server when it's known. */
  readonly fix: string;

  constructor(details: LoginRequiredDetails = {}) {
    const { server, signedInTo = [], problem = "missing" } = details;
    super(loginMessage(server, signedInTo, problem));
    this.name = "LoginRequiredError";
    this.server = server;
    this.signedInTo = signedInTo;
    this.fix = server ? `barndog login --server ${server}` : "barndog login";
  }
}

function loginMessage(
  server: string | undefined,
  signedInTo: readonly string[],
  problem: LoginProblem,
) {
  if (!server) {
    return "You're not signed in.";
  }

  const what =
    problem === "ended"
      ? `Your sign-in to ${server} has ended`
      : `You're not signed in to ${server}`;

  return signedInTo.length
    ? `${what}; you're signed in to ${signedInTo.join(", ")}.`
    : `${what}.`;
}

/** Servers with a saved session that hasn't expired, other than `except`. */
async function otherSessions(runtime: RuntimeContext, except: string) {
  const { servers } = await readCredentials(runtime);

  return Object.entries(servers)
    .filter(
      ([server, credential]) =>
        server !== except && Date.parse(credential.expiresAt) > Date.now(),
    )
    .map(([server]) => server);
}

/** A 404 or 405 every BarnDog server would answer in JSON. */
const notBarnDog = (response: Response) =>
  (response.status === HTTP_STATUS.notFound ||
    response.status === HTTP_STATUS.methodNotAllowed) &&
  !response.headers.get(HTTP_HEADER.contentType)?.startsWith(JSON_MEDIA_TYPE);

/**
 * Validates a bare HTTP(S) origin; HTTP is allowed only on loopback, and
 * credentials or URL suffixes are rejected.
 */
export function normalizeServer(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new CliError(
      `${value} isn't a server address. Use one like https://barndog.dev.`,
    );
  }

  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new CliError(
      `${value} must use https://. Plain http:// works only for localhost.`,
    );
  }

  return url.origin;
}

/**
 * Creates an origin-bound fetch with optional saved credentials, redirect
 * rejection and a 30-second request timeout.
 */
export function serverFetch(
  server: string,
  runtime: RuntimeContext,
  { authenticated = true }: { authenticated?: boolean } = {},
): typeof fetch {
  const origin = normalizeServer(server);

  return async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== origin) {
      throw new Error("Refusing to send credentials to another server");
    }

    const headers = new Headers(request.headers);
    if (authenticated) {
      const credential = (await readCredentials(runtime)).servers[origin];
      if (!credential || Date.parse(credential.expiresAt) <= Date.now()) {
        throw new LoginRequiredError({
          server: origin,
          signedInTo: await otherSessions(runtime, origin),
          problem: credential ? "ended" : "missing",
        });
      }

      headers.set(HTTP_HEADER.authorization, `Bearer ${credential.token}`);
    }

    let response: Response;
    try {
      response = await fetch(request, {
        headers,
        redirect: "error",
        signal: AbortSignal.any([
          request.signal,
          AbortSignal.timeout(API_REQUEST_TIMEOUT_MS),
        ]),
      });
    } catch (error) {
      // A caller's own abort (such as a cancelled sign-in) stays an abort.
      if (request.signal.aborted) {
        throw error;
      }

      throw new ServerUnreachableError(origin, { cause: error });
    }

    if (notBarnDog(response)) {
      throw new NotBarnDogServerError(origin);
    }

    if (response.status === HTTP_STATUS.unauthorized && authenticated) {
      throw new LoginRequiredError({
        server: origin,
        signedInTo: await otherSessions(runtime, origin),
        problem: "ended",
      });
    }

    return response;
  };
}

/** The contract's typed client; openapi-fetch doesn't name the type for our paths. */
export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * A typed client for the BarnDog API that sends the saved credential for
 * `server`, refusing redirects and requests to other origins.
 */
export function apiClient(server: string, runtime: RuntimeContext): ApiClient {
  return createApiClient({
    baseUrl: normalizeServer(server),
    fetch: serverFetch(server, runtime),
  });
}
