/** A fix as the server sends it, the way the CLI prints `Fix:` and `Command:`. */
export type Fix = { fix?: string; command?: string };

/**
 * Commands this app has a page for, so the fix can be made here. A longer
 * command comes before the group it belongs to.
 */
const pages = [
  { command: "barndog status", path: "/", name: "Overview" },
  { command: "barndog auth status", path: "/settings", name: "Settings" },
  { command: "barndog doctor", path: "/doctor", name: "Doctor" },
  { command: "barndog harnesses", path: "/tools", name: "Coding tools" },
  { command: "barndog mcp env", path: "/variables", name: "MCP variables" },
  { command: "barndog sets", path: "/sets", name: "Sets" },
  { command: "barndog restore", path: "/adopt", name: "Adopt" },
  { command: "barndog adopt", path: "/adopt", name: "Adopt" },
  { command: "barndog skills", path: "/skills", name: "Skills" },
  { command: "barndog mcp", path: "/mcp", name: "MCP servers" },
  { command: "barndog hooks", path: "/hooks", name: "Hooks" },
];

/** The page that does what a command does, when there is one. */
export const pageFor = (command: string) =>
  pages.find(
    (page) =>
      command === page.command || command.startsWith(`${page.command} `),
  );

/** The fix this app carries out itself, from any page. */
export const SYNC_COMMAND = "barndog sync";

/**
 * What to say and what to run. A command that changes something comes apart
 * from the words that explain it; any other fix is one or the other, and one
 * that is a command starts with `barndog`.
 */
export function fixParts({ fix, command }: Fix): Fix {
  return !command && fix?.startsWith("barndog ")
    ? { command: fix }
    : { fix, command };
}
