/**
 * How the ⌘K palette narrows its list. The command's default fuzzy filter keeps
 * anything with the typed letters in order anywhere, so "lin" matched Skills
 * whose descriptions read "heLps wIth … variaNt". Here every typed word must
 * begin a word of the item's name or keywords (kind, origin, description):
 * "lin" finds linear but not billing-helper, and "helper 10" finds
 * auth-helper-10.
 */

/** An item as the palette's filter sees it. */
type PaletteItem = { label: string; keywords?: string[] };

/** "api-helper-6" → ["api", "helper", "6"]; "MCP server" → ["mcp", "server"]. */
function words(text: string) {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const begins = (candidates: string[], term: string) =>
  candidates.some((word) => word.startsWith(term));

/**
 * 0 hides the item. Otherwise the score says how close the match is: the
 * whole name, the start of the name, words of the name, or words anywhere.
 */
export function paletteScore(item: PaletteItem, query: string): number {
  const terms = words(query);
  if (!terms.length) {
    return 1;
  }

  const label = item.label.toLowerCase();
  const typed = query.trim().toLowerCase();
  if (label === typed) {
    return 4;
  }

  if (label.startsWith(typed)) {
    return 3;
  }

  const labelWords = words(label);
  if (terms.every((term) => begins(labelWords, term))) {
    return 2;
  }

  const allWords = [...labelWords, ...(item.keywords ?? []).flatMap(words)];

  return terms.every((term) => begins(allWords, term)) ? 1 : 0;
}
