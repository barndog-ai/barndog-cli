import type { RuntimeContext } from "../../runtime.js";
import { z } from "zod";
import {
  contextSchema,
  memberSchema,
  scopeSchema,
} from "@barndog-ai/api-contract";

import type { Connection } from "../../config/settings.js";
import { CliError } from "../../errors.js";
import { only } from "../../shared/lookup.js";
import { splitOrigin } from "../../shared/patterns.js";
import { apiClient } from "../auth/transport.js";
import { parsed } from "./client.js";

/**
 * Whether an asset or scope belongs to the origin `selector` names: `org`,
 * `me`, `local`, `team/<slug>`, `repo/<slug>`, `dev/<slug>`, or a type with an
 * ID instead of a slug.
 */
export function matchesOrigin(
  origin: { type: string; id: string; slug?: string; localOnly?: boolean },
  selector: string,
  conn: Pick<Connection, "organizationId"> & { developerId?: string },
) {
  if (selector === "local") {
    return origin.localOnly === true;
  }

  if (selector === "org") {
    return origin.type === "org" && origin.id === conn.organizationId;
  }

  if (selector === "me") {
    return origin.type === "dev" && origin.id === conn.developerId;
  }

  const { type, value = "" } = splitOrigin(selector);

  return origin.type === type && [origin.id, origin.slug].includes(value);
}

/** A scope as the server lists it, with whether the developer can publish there. */
export type ApiScope = z.infer<typeof scopeSchema>;

/** The scopes the developer can see: the organization, teams, repositories and their own. */
export function scopes(
  conn: Connection,
  runtime: RuntimeContext,
): Promise<ApiScope[]> {
  return parsed(
    z.array(scopeSchema),
    apiClient(conn.server, runtime).GET("/v1/scopes"),
  );
}

/**
 * The scope an origin selector names, among those the developer can use.
 * Organization admins can also name any member's personal scope.
 */
export async function selectOrigin(
  selector: string,
  conn: Connection,
  runtime: RuntimeContext,
) {
  const visible = await scopes(conn, runtime);
  const matches = visible.filter((s) => matchesOrigin(s, selector, conn));
  const personal = splitOrigin(selector);
  if (
    !matches.length &&
    personal.type === "dev" &&
    personal.value !== undefined
  ) {
    const actor = contextSchema.parse(
      (await apiClient(conn.server, runtime).GET("/v1/context")).data,
    );

    if (actor.developer.role === "organization_admin") {
      const members = z
        .array(memberSchema)
        .parse(
          (
            await apiClient(conn.server, runtime).GET(
              "/v1/organization/members",
            )
          ).data,
        );

      for (const member of members) {
        const origin = {
          type: "dev" as const,
          id: member.id,
          slug: member.slug,
          name: member.name,
          canPublish: true,
        };

        if (matchesOrigin(origin, selector, conn)) {
          matches.push(origin);
        }
      }
    }
  }

  const match = only(matches);
  if (!match) {
    throw new CliError(
      `No scope named ${selector} that you can use.`,
      "barndog sets list",
    );
  }

  return match;
}

/** How an asset the developer lost access to is labeled where others show their scope. */
export const NOT_SHARED = "no longer shared";

/** Human scope label such as local, org, team/engineering, repo/web or dev/john. */
export function originLabel(origin: {
  type: string;
  slug?: string | null;
  id?: string;
  localOnly?: boolean;
  notShared?: boolean;
}): string {
  if (origin.notShared) {
    return NOT_SHARED;
  }

  if (origin.localOnly || origin.type === "local") {
    return "local";
  }

  return origin.type === "org"
    ? "org"
    : `${origin.type}/${origin.slug ?? origin.id ?? "unknown"}`;
}
