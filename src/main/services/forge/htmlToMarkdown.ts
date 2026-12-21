import TurndownService from 'turndown';
import { htmlNestingDepth, stripHtmlTags } from '@shared/htmlText';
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

/** Turndown's walk costs about the text's length times its nesting (an
 *  element's blank check walks all it holds), on the main process: past
 *  either bound, a few hundred milliseconds, the text reads as plain text. */
const MAX_NESTING = 40;
const MAX_CONVERTED_CHARS = 100_000;

/** Elements that start a line of their own, where plain text keeps a break. */
const BLOCK =
  /^(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)$/;

/** Azure DevOps' rich text (a work item's fields, its comments) as Markdown. */
export function htmlToMarkdown(html: string): string {
  const affordable = html.length <= MAX_CONVERTED_CHARS && htmlNestingDepth(html) <= MAX_NESTING;
  const markdown = affordable ? turndown.turndown(html) : plainText(html);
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
  return lines.join('\n').trim();
}

/** `html`'s text, escaped as turndown escapes text, a line break where a block was: no DOM walk. */
function plainText(html: string): string {
  const text = stripHtmlTags(html, (name) => (BLOCK.test(name) ? '\n' : ''));
  // Escaped line by line: what turndown escapes at a text's start (`1. `, `#`) matters at each line's.
  return decodeEntities(text)
    .split('\n')
    .map((line) => turndown.escape(line))
    .join('\n');
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

/** `text` with its common named entities and its numeric ones decoded; a
 *  control character one names is dropped, an entity it doesn't know kept. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (entity, name: string) => {
    if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? entity;
    const code =
      name[1] === 'x' || name[1] === 'X'
        ? parseInt(name.slice(2), 16)
        : parseInt(name.slice(1), 10);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return entity;
    if ((code < 0x20 && code !== 9 && code !== 10) || (code >= 0x7f && code < 0xa0)) return '';
    return String.fromCodePoint(code);
  });
}
