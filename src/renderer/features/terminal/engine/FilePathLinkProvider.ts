import type { Terminal, ILinkProvider, ILink } from '@xterm/xterm';
import { readRun } from './bufferRun';

// A known extension: the strong false-positive guard
const EXTENSIONS =
  'ts|tsx|js|jsx|mjs|cjs|json|md|mdx|py|rb|rs|go|java|kt|swift|c|cpp|h|hpp|css|scss|less|html|xml|yaml|yml|toml|sql|sh|bash|zsh|vue|svelte|astro|graphql|gql|proto|prisma|env|lock|txt|csv|log|conf|cfg|ini|makefile|dockerfile';

// A negative lookbehind (no path character before it) handles Claude Code's TUI
// characters (⏺, ⎿, box-drawing) without enumerating them
const FILE_PATH_RE = new RegExp(
  `(?:^|(?<![\\w.@/\\\\-]))` + // boundary: not preceded by a path character
    `(` +
    `(?:\\.{0,2}/)?` + // optional ./ or ../ or / prefix
    `[\\w.@-]+(?:/[\\w.@-]+)+` + // at least one dir separator (avoids matching lone filenames)
    `\\.(?:${EXTENSIONS})(?![\\w.])` + // require known extension (word boundary prevents .ts matching .tsx)
    `(?::(\\d+)(?::(\\d+))?)?)`, // optional :line:col
  'gi',
);

interface ParsedLink {
  text: string;
  filePath: string;
  line?: number;
  col?: number;
  startIndex: number;
  endIndex: number;
}

function parseLinksFromText(lineText: string): ParsedLink[] {
  const links: ParsedLink[] = [];
  FILE_PATH_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = FILE_PATH_RE.exec(lineText)) !== null) {
    const fullMatch = match[0];
    const startIndex = match.index;

    const line = match[2] ? parseInt(match[2], 10) : undefined;
    const col = match[3] ? parseInt(match[3], 10) : undefined;

    const colonSuffix =
      col != null ? `:${match[2]}:${match[3]}` : line != null ? `:${match[2]}` : '';
    const filePath = fullMatch.slice(0, fullMatch.length - colonSuffix.length);

    links.push({
      text: fullMatch,
      filePath,
      line,
      col,
      startIndex,
      endIndex: startIndex + fullMatch.length,
    });
  }

  return links;
}

export class FilePathLinkProvider implements ILinkProvider {
  constructor(
    private terminal: Terminal,
    private onOpen: (filePath: string, line?: number, col?: number) => void,
  ) {}

  provideLinks(row: number, callback: (links: ILink[] | undefined) => void): void {
    const buffer = this.terminal.buffer.active;
    const y = row - 1;
    if (!buffer.getLine(y)) return callback(undefined);

    // The whole wrapped run this row is part of, so a path is found from any of its rows.
    let first = y;
    while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
    let last = y;
    while (buffer.getLine(last + 1)?.isWrapped) last++;
    const run = readRun(buffer, first, last);

    const links: ILink[] = parseLinksFromText(run.text)
      .map((p) => ({
        range: run.range(p.startIndex, p.endIndex),
        text: p.text,
        decorations: { pointerCursor: true, underline: true },
        activate: () => this.onOpen(p.filePath, p.line, p.col),
      }))
      .filter(({ range }) => range.start.y <= row && row <= range.end.y);
    callback(links.length > 0 ? links : undefined);
  }
}
