import TurndownService from 'turndown';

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

/** A fenced code block's opening or closing fence (CommonMark: up to three spaces in). */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Azure DevOps' rich text (a work item's fields, its comments) as Markdown. */
export function htmlToMarkdown(html: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  // Its editor writes &nbsp; for many a plain space.
  for (const line of turndown
    .turndown(html)
    .replace(/\u00a0/g, ' ')
    .split('\n')) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      // A code block keeps its lines as they are, blank ones too.
      lines.push(line);
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      continue;
    }
    if (marker) fence = marker;
    // Its editor writes a blank line as `<div><br></div>`, a line of only the
    // break's spaces; a run of them is one paragraph break.
    if (line.trim()) lines.push(line);
    else if (lines.length && lines.at(-1) !== '') lines.push('');
  }
  return lines.join('\n').trim();
}
