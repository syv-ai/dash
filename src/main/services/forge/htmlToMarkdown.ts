import TurndownService from 'turndown';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});

// An Azure DevOps attachment answers only with the project's credential,
// which the renderer never holds: an image there would show broken, so it is a link.
turndown.addRule('imageAsLink', {
  filter: 'img',
  replacement: (_content, node) => {
    const img = node as HTMLImageElement;
    const src = img.getAttribute('src');
    return src ? `[${img.getAttribute('alt') || 'image'}](${src})` : '';
  },
});

/** Azure DevOps' rich text (a work item's fields, its comments) as Markdown. */
export function htmlToMarkdown(html: string): string {
  return (
    turndown
      .turndown(html)
      // Its editor writes &nbsp; for many a plain space.
      .replace(/\u00a0/g, ' ')
      .split('\n')
      // Its editor writes a blank line as `<div><br></div>`, a line of only the break's spaces.
      .map((line) => (line.trim() ? line : ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}
