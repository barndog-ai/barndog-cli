import { readFileSync } from "node:fs";
import { z } from "zod";

import { defaultServer } from "./config/build.js";
import { breakingChangesSchema } from "./features/update-check/index.js";

/** Read from package.json beside dist/, so the version can't drift. */
const manifest = z
  .object({ version: z.string(), breakingChanges: breakingChangesSchema })
  .parse(
    JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ),
  );

export const cliVersion = manifest.version;

/** What each release up to this one broke. */
export const cliBreakingChanges = manifest.breakingChanges;

/** What `barndog --version` prints: enough to tell builds apart in a support report. */
export function versionReport(platform: NodeJS.Platform) {
  return [
    `barndog ${cliVersion}`,
    `Node.js ${process.version} on ${platform} ${process.arch}`,
    `Default server ${defaultServer}`,
  ].join("\n");
}
