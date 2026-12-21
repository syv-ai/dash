/**
 * Each tag and comment of `html` as its `[start, end)` span, in order; a `<`
 * that never closes is text. One forward scan: a pattern's search from each
 * `<` would be quadratic on text holding many and no `>`.
 */
function* htmlTagSpans(html: string): Generator<[number, number]> {
  // Once a search finds no closer, none after it will either.
  let commentsClose = true;
  let tagsClose = true;
  const tagEnd = (at: number): number => {
    if (commentsClose && html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at + 4);
      if (close !== -1) return close + 3;
      commentsClose = false;
    }
    if (!tagsClose) return -1;
    const close = html.indexOf('>', at + 1);
    if (close === -1) tagsClose = false;
    return close === -1 ? -1 : close + 1;
  };
  for (let at = html.indexOf('<'); at !== -1; ) {
    const end = tagEnd(at);
    if (end === -1) {
      at = html.indexOf('<', at + 1);
      continue;
    }
    yield [at, end];
    at = html.indexOf('<', end);
  }
}

/** A tag's element name, lower-cased, or '' for a comment or declaration. */
function tagName(html: string, [start, end]: [number, number]): string {
  // Element names are short: a bounded slice keeps the match linear.
  const head = html.slice(start, Math.min(end, start + 16));
  return /^<\/?([a-z][a-z0-9]*)/i.exec(head)?.[1]?.toLowerCase() ?? '';
}

/** Raw HTML's text: each tag and comment replaced by what `tagText` makes of its name ('' for a comment), entities left as written. */
export function stripHtmlTags(html: string, tagText: (name: string) => string = () => ''): string {
  let text = '';
  let from = 0;
  for (const span of htmlTagSpans(html)) {
    text += html.slice(from, span[0]) + tagText(tagName(html, span));
    from = span[1];
  }
  return text + html.slice(from);
}

/** Elements that never hold others, so open none. */
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** How deep `html`'s elements nest at most, counting each open tag until its close. */
export function htmlNestingDepth(html: string): number {
  let depth = 0;
  let deepest = 0;
  for (const span of htmlTagSpans(html)) {
    const name = tagName(html, span);
    if (!name || VOID.has(name) || html[span[1] - 2] === '/') continue;
    if (html[span[0] + 1] === '/') depth = Math.max(0, depth - 1);
    else deepest = Math.max(deepest, ++depth);
  }
  return deepest;
}
