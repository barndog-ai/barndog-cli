/**
 * Where everything the CLI prints reaches the terminal. Output that isn't a
 * terminal, such as a pipe or a file, gets the text unchanged.
 */
import { wrapText } from "./wrap.js";

/** `exact` prints file contents, diffs and JSON as they are, however long their lines. */
export type WriteOptions = { exact?: boolean };

export type Write = (message: string, options?: WriteOptions) => void;

const fit = (message: string, stream: NodeJS.WriteStream) =>
  stream.isTTY && stream.columns ? wrapText(message, stream.columns) : message;

export const print: Write = (message, { exact = false } = {}) =>
  console.log(exact ? message : fit(message, process.stdout));

export const printError = (message: string) =>
  console.error(fit(message, process.stderr));
