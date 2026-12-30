#!/usr/bin/env node
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CommanderError, InvalidArgumentError } from "commander";
import {
  assertCommandAvailable,
  currentSetupMode,
} from "./commands/availability.js";
import { captureRuntime, createProgram } from "./program.js";
import type { RuntimeContext } from "./runtime.js";
import { renderError, renderJsonError } from "./ui/output.js";
import { json } from "./ui/format.js";
import { print, printError } from "./ui/print.js";
import { CliError, NothingToDoError, promptCancelled } from "./errors.js";
import { recordRun, updateCheck } from "./features/update-check/index.js";
import { takeNotices } from "./features/environment/notices.js";
import { renderNotices } from "./ui/unavailable.js";
import { renderChangedNotice, renderUpdateNotice } from "./ui/update.js";
import { cliBreakingChanges, cliVersion } from "./version.js";
import { configureValidationMessages } from "./shared/validation-messages.js";

// Parsing errors happen before any action runs, so read the flag directly.
const words = process.argv.slice(2);
const end = words.indexOf("--");
const asJson = (end < 0 ? words : words.slice(0, end)).includes("--json");

/** JSON is for a program to read, so only text is fitted to the terminal. */
function reportError(error: unknown) {
  if (asJson) {
    console.error(renderJsonError(error));
  } else {
    printError(renderError(error));
  }
}

const reportMessage = (message: string) =>
  print(asJson ? json({ message }) : message, { exact: asJson });

configureValidationMessages();

let runtime: RuntimeContext;
try {
  runtime = captureRuntime();
} catch (error) {
  // No command has started yet, so nothing below can run either.
  reportError(error);
  process.exit(1);
}

try {
  await createProgram({
    runtime,
    guard: (path, options) => assertCommandAvailable(path, options, runtime),
    setupMode: await currentSetupMode(runtime),
    ...(asJson ? { writeError: () => undefined } : {}),
  }).parseAsync(process.argv);
} catch (error) {
  if (
    error instanceof CommanderError &&
    !(error instanceof InvalidArgumentError)
  ) {
    // Commander already printed help or the parsing error, unless it was silenced for --json.
    process.exitCode = error.exitCode;
    if (asJson && error.exitCode) {
      console.error(
        renderJsonError(
          new CliError(
            error.code === "commander.help"
              ? "Choose a subcommand. Add --help to see them."
              : error.message.replace(/^error: /, ""),
          ),
        ),
      );
    }
  } else if (promptCancelled(error)) {
    const message = "Cancelled. Nothing was changed.";
    reportMessage(message);
    process.exitCode = 130;
  } else if (error instanceof NothingToDoError) {
    reportMessage(error.message);
  } else {
    reportError(error);
    process.exitCode = 1;
  }
}

// After the command, on stderr, so it never changes what a script reads; and
// it can never fail the command.
if (!asJson && process.stderr.isTTY) {
  try {
    for (const line of renderNotices(await takeNotices(runtime))) {
      console.error(line);
    }
  } catch {
    // They stay saved for the next command.
  }

  try {
    const check = await updateCheck(cliVersion, runtime, cliBreakingChanges);
    if (check?.changedSince.length) {
      printError(
        renderChangedNotice(cliVersion, check.changedSince).join("\n"),
      );
    }

    if (check?.update) {
      printError(renderUpdateNotice(check.update).join("\n"));
    }

    // After both notices, which a cache that can't be written shouldn't hide;
    // before the check below, which rewrites the same file.
    if (check) {
      await recordRun(cliVersion, runtime);
    }

    if (check?.due) {
      spawn(
        process.execPath,
        [
          fileURLToPath(new URL("entry/update-check.js", import.meta.url)),
          runtime.home,
        ],
        { detached: true, windowsHide: true, stdio: "ignore" },
      )
        .on("error", () => {})
        .unref();
    }
  } catch {
    // The next command checks again.
  }
}
