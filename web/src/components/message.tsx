/**
 * A message in the command line's words. One about a file ends with the lines
 * it means, after a blank line and with a `^` under the character, so those
 * keep their shape.
 */
export function Message({ text }: { text: string }) {
  const [sentence, ...quoted] = text.trim().split("\n\n");

  return (
    <>
      {sentence}
      {quoted.length ? (
        <span className="mt-1.5 block font-mono text-xs font-normal whitespace-pre-wrap">
          {quoted.join("\n\n")}
        </span>
      ) : null}
    </>
  );
}
