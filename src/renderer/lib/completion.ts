/** The items whose name starts with `query`, then those whose name has it
 *  elsewhere; case-insensitive, at most `limit`. */
export function rankMatches<T>(
  items: readonly T[],
  nameOf: (item: T) => string,
  query: string,
  limit = 8,
): T[] {
  const q = query.toLowerCase();
  const name = (item: T) => nameOf(item).toLowerCase();
  const starts = items.filter((item) => name(item).startsWith(q));
  const contains = items.filter((item) => !name(item).startsWith(q) && name(item).includes(q));
  return [...starts, ...contains].slice(0, limit);
}

/**
 * `text` with the token whose sigil is at `start` (typed up to `caret`)
 * replaced by `sigil + name` and a space, the caret after it. The rest of a
 * name the caret is inside goes (what `rest` matches right after the caret),
 * and a space already there isn't doubled.
 */
export function replaceToken(
  text: string,
  { start, caret }: { start: number; caret: number },
  token: { sigil: string; name: string; rest: RegExp },
): { text: string; caret: number } {
  const inserted = `${token.sigil}${token.name} `;
  const after = text
    .slice(caret)
    .replace(new RegExp(`^(?:${token.rest.source})`, 'u'), '')
    .replace(/^ /, '');
  return { text: text.slice(0, start) + inserted + after, caret: start + inserted.length };
}
