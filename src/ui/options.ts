import { InvalidArgumentError } from "commander";
import { POSITIVE_INTEGER } from "../shared/patterns.js";

/** Commander option parser for counts, pages, line numbers and revisions. */
export function positiveInteger(value: string): number {
  if (!POSITIVE_INTEGER.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new InvalidArgumentError("Use a positive integer");
  }

  return Number(value);
}

/** The highest TCP port, whose field in the protocol holds 16 bits. */
const MAX_PORT = 65535;

/** Commander option parser for a port to listen on. */
export function portNumber(value: string): number {
  if (!POSITIVE_INTEGER.test(value) || Number(value) > MAX_PORT) {
    throw new InvalidArgumentError(`Use a number from 1 to ${MAX_PORT}`);
  }

  return Number(value);
}
