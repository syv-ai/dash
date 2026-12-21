import { createDocument } from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { withoutControlChars } from '@shared/controlText';
import { closesFence, openingFence } from '@shared/markdownText';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});

// The renderer's Markdown drops inline HTML, so a `<` the text holds
// (`List&lt;string&gt;`) is escaped or it would take what follows with it.
turndown.escape = (text) =>
  TurndownService.prototype.escape.call(turndown, text).replace(/</g, '\\<');

turndown.remove(['style', 'script']);

// An Azure DevOps attachment answers only with the project's credential,
// which the renderer never holds: an image there would show broken, so it is
// a link. One inlined as a `data:` URI is no place to go, so it is only named.
turndown.addRule('imageAsLink', {
  filter: 'img',
  replacement: (_content, node) => {
    const img = node as HTMLImageElement;
    const src = img.getAttribute('src')?.trim();
    if (!src) return '';
    const alt = (img.getAttribute('alt') || 'image').replace(/[[\]\\]/g, '\\$&');
    return /^data:/i.test(src) ? alt : `[${alt}](${src})`;
  },
});

/** Past this, only the text's start is read: the parser itself is quadratic
 *  on some markup (thousands of formatting elements left open, each later
 *  tag searching them all), about a second and a half at this length. */
const MAX_PARSED_CHARS = 100_000;

/** Turndown checks each element against all it holds (its blank and spacing
 *  checks read its text and search it for void elements), so its walk costs
 *  about the sum of every node's depth; past this bound, a few hundred
 *  milliseconds on the main process, the text reads as plain text. */
const MAX_CONVERSION_COST = 100_000;

/** Elements that start a line of their own, where plain text keeps a break. */
const BLOCK =
  /^(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)$/i;

/** Bidi embeddings, overrides and isolates, zero-width spaces and marks, and the BOM: each can make text read as other than it is. */
const UNSEEN = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Azure DevOps' rich text (a work item's fields, its comments) as Markdown. */
export function htmlToMarkdown(html: string): string {
  const cut = html.length > MAX_PARSED_CHARS;
  // `<body>` first, so what would go in the head (a `<style>`, a `<meta>`) stays in the text's place.
  const body = createDocument(`<body>${cut ? html.slice(0, MAX_PARSED_CHARS) : html}`).body;
  const markdown =
    conversionCost(body) <= MAX_CONVERSION_COST ? turndown.turndown(body) : plainText(body);
  const lines: string[] = [];
  let fence: string | undefined;
  // Its editor writes &nbsp; for many a plain space.
  for (const line of markdown.replace(/\u00a0/g, ' ').split('\n')) {
    if (fence) {
      // A code block keeps its lines as they are, blank ones too.
      lines.push(line);
      if (closesFence(line, fence)) fence = undefined;
      continue;
    }
    fence = openingFence(line);
    // Its editor writes a blank line as `<div><br></div>`, a line of only the
    // break's spaces; a run of them is one paragraph break.
    if (line.trim()) lines.push(line);
    else if (lines.length && lines.at(-1) !== '') lines.push('');
  }
  const text = withoutControlChars(lines.join('\n').trim()).replace(UNSEEN, '');
  return cut ? `${text}\n\n…` : text;
}

/** The sum of the depth of each node `root` holds, counted only until it passes `MAX_CONVERSION_COST`. */
function conversionCost(root: Node): number {
  let cost = 0;
  // A stack, not recursion: a tree may nest deeper than the call stack goes.
  const stack: Array<[Node, number]> = [[root, 0]];
  for (let next = stack.pop(); next && cost <= MAX_CONVERSION_COST; next = stack.pop()) {
    const [node, depth] = next;
    cost += depth;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      stack.push([child, depth + 1]);
    }
  }
  return cost;
}

/** `root`'s text, escaped as turndown escapes text, a line break where a block was. */
function plainText(root: Node): string {
  const parts: string[] = [];
  // A stack, not recursion, as in `conversionCost`; a string on it is a block's closing break.
  const stack: Array<Node | string> = [root];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (typeof next === 'string') parts.push(next);
    else if (next.nodeType === next.TEXT_NODE) parts.push(next.textContent ?? '');
    else if (next.nodeType === next.ELEMENT_NODE && !/^(?:script|style)$/i.test(next.nodeName)) {
      if (BLOCK.test(next.nodeName)) {
        parts.push('\n');
        stack.push('\n');
      }
      for (let child = next.lastChild; child; child = child.previousSibling) stack.push(child);
    }
  }
  // Escaped line by line: what turndown escapes at a text's start (`1. `, `#`) matters at each line's.
  return parts
    .join('')
    .split('\n')
    .map((line) => turndown.escape(line))
    .join('\n');
}
