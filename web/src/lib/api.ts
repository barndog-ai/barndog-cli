/**
 * Calls the `barndog ui` server. Every route and its types come from the
 * server's own contract, so a change there fails to compile here.
 */
import type { Api, ApiFailure, RouteName } from "../../../src/ui/web/api";

export type { RouteName };

export type Output<K extends RouteName> = Api[K]["output"];

export type Input<K extends RouteName> = Api[K]["input"];

const TOKEN_KEY = "barndog-ui-token";

/**
 * The run's token arrives in the URL fragment, which never reaches a server
 * or a Referer header. Keep it for this tab and take it out of the address bar.
 */
function readToken(): string {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const fromUrl = fragment.get("token");
  if (fromUrl) {
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
    history.replaceState(null, "", window.location.pathname);

    return fromUrl;
  }

  return sessionStorage.getItem(TOKEN_KEY) ?? "";
}

const token = readToken();

/** A failure the server explained, with the step that fixes it. */
export class ApiError extends Error {
  readonly fix?: string;
  readonly command?: string;
  readonly status: number;

  constructor(status: number, failure: ApiFailure["error"]) {
    super(failure.message);
    this.status = status;
    this.fix = failure.fix;
    this.command = failure.command;
  }
}

function isFailure(value: unknown): value is ApiFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "object" &&
    value.error !== null &&
    "message" in value.error
  );
}

export async function call<K extends RouteName>(
  route: K,
  input: Input<K>,
): Promise<Output<K>> {
  let response: Response;
  try {
    response = await fetch(`/api/${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-BarnDog-Token": token,
      },
      body: JSON.stringify(input),
    });
  } catch {
    throw new ApiError(0, {
      message: "Can't reach barndog ui. Is it still running in your terminal?",
      fix: "barndog ui",
    });
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      response.status,
      isFailure(body)
        ? body.error
        : { message: `The server answered ${response.status}.` },
    );
  }

  return body as Output<K>;
}

export const hasToken = () => token !== "";
