import type { Terminal, ILinkProvider, ILink } from '@xterm/xterm';
import { readAround } from './bufferRun';

/** The longest path worth linking: Linux's PATH_MAX (macOS's is 1024). */
const PATH_MAX = 4096;

// A known extension: the strong false-positive guard
const EXTENSIONS =
  'ts|tsx|js|jsx|mjs|cjs|json|md|mdx|py|rb|rs|go|java|kt|swift|c|cpp|h|hpp|css|scss|less|html|xml|yaml|yml|toml|sql|sh|bash|zsh|vue|svelte|astro|graphql|gql|proto|prisma|env|lock|txt|csv|log|conf|cfg|ini|makefile|dockerfile';

// A negative lookbehind (no path character before it) handles Claude Code's TUI
// characters (⏺, ⎿, box-drawing) without enumerating them
const FILE_PATH_RE = new RegExp(
  `(?:^|(?<![\\w.@/\\\\-]))` + // boundary: not preceded by a path character
    `(` +
    `(?:(?:~|\\.{0,2})/)?` + // optional ~/ or ./ or ../ or / prefix
    `[\\w.@-]+(?:/[\\w.@-]+)+` + // at least one dir separator (avoids matching lone filenames)
    `\\.(?:${EXTENSIONS})(?![\\w.])` + // require known extension (word boundary prevents .ts matching .tsx)
    `(?::(\\d+)(?::(\\d+))?)?)`, // optional :line:col
  'gi',
);

const PATH_CHAR = /[\w.@/\\:-]/;

/** Where the path characters a match ends in run out. */
function pathEnd(text: string, from: number): number {
  let end = from;
  while (end < text.length && PATH_CHAR.test(text[end]!)) end++;
  return end;
}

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
    if (!buffer.getLine(row - 1)) return callback(undefined);
    const run = readAround(buffer, row, this.terminal.cols, PATH_MAX);

    const links: ILink[] = parseLinksFromText(run.text)
      // Part of a path the window cut (the match may stop at an inner `.ts/`): longer than any
      // path a file has, or a prefix of one.
      .filter((p) => !run.cut(p.startIndex, pathEnd(run.text, p.endIndex)))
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
