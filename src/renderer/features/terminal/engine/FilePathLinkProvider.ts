import type { Terminal, ILinkProvider, ILink } from '@xterm/xterm';
import { readAround } from './bufferRun';

/** The longest path worth linking: Linux's PATH_MAX (macOS's is 1024). */
const PATH_MAX = 4096;

// A known extension: the strong false-positive guard
const EXTENSIONS =
  'ts|tsx|js|jsx|mjs|cjs|json|md|mdx|py|rb|rs|go|java|kt|swift|c|cpp|h|hpp|css|scss|less|html|xml|yaml|yml|toml|sql|sh|bash|zsh|vue|svelte|astro|graphql|gql|proto|prisma|env|lock|txt|csv|log|conf|cfg|ini|makefile|dockerfile';

// A letter of any script: `møde`, `文档`.
const LETTER = '\\p{L}\\p{M}\\p{N}_';
// Han and kana run on without spaces, so before a path they are the sentence
// (`查看src/a.ts`), not its first folder.
const FIRST = `[[${LETTER}.@\\-]--[\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}]]`;
// A route's folder: `[id]`, `[[...slug]]`, `(group)`. Only balanced, as a path is often itself in brackets.
const BRACKETED = `(?:\\[{1,2}[${LETTER}.@+\\-]*\\]{1,2}|\\([${LETTER}.@+\\-]*\\))`;
const SEGMENT = `(?:[${LETTER}.@+\\-]|${BRACKETED})+`;
// A short name has a `~` (`RUNNER~1`). A quantifier around SEGMENT's own would never end on a long
// name without an extension.
const WINDOWS_SEGMENT = `(?:[${LETTER}.@+\\-~]|${BRACKETED})+`;

const PATH =
  // optional ~/ or ./ or ../ or / prefix; a / after a name or a bracket is inside a longer path
  `(?:(?:~|\\.{1,2}|(?<![${LETTER}\\)\\]\\}]))/)?` +
  `(?:${FIRST}${SEGMENT}|${FIRST}|${BRACKETED})` +
  `(?:/${SEGMENT})+`; // at least one dir separator (avoids matching lone filenames)

// `C:\x` or `C:/x`, or a share: `\\server\share\x`, `\\wsl$\Ubuntu\x`. After a `:`, two
// backslashes are a drive path's own, escaped (`"C:\\x"`).
const SHARE_NAME = `[${LETTER}][${LETTER}.$\\-]*`;
const WINDOWS_PATH =
  `(?:[A-Za-z]:|(?<!:)\\\\\\\\${SHARE_NAME}\\\\${SHARE_NAME})` + `(?:[\\/\\\\]${WINDOWS_SEGMENT})+`;

// A negative lookbehind (no path character before it) handles Claude Code's TUI
// characters (⏺, ⎿, box-drawing) without enumerating them
const linkPattern = (path: string) =>
  new RegExp(
    `(?<!${FIRST}|[\\/\\\\])` + // boundary: not preceded by a path character
      `((?:${path})` +
      `\\.(?:${EXTENSIONS})(?!\\.?\\w)` + // require known extension (`.ts` isn't `.tsx` or `.ts.map`; a sentence's full stop may follow)
      `(?::(\\d+)(?::(\\d+))?)?)`, // optional :line:col
    'giv',
  );
const FILE_PATH_RE = linkPattern(PATH);
/** Only on Windows: elsewhere such text names no file. */
const WINDOWS_FILE_PATH_RE = linkPattern(`${WINDOWS_PATH}|${PATH}`);

const PATH_CHAR = /[\p{L}\p{M}\p{N}_.@+()[\]/\\:-]/u;

/** What ends one token of a line and begins the next: what a path can't hold unescaped, a symbol
 *  (`→`, `│`), a quote that opens (`a'b` holds one) and a Markdown link's middle. */
const TOKEN_BREAK = /[\s"`<>|]|(?=[^ -~])\p{S}|(?<![\p{L}\p{M}\p{N}_])'|\]\(/u;

/**
 * `start` is inside a longer path, past a character the pattern doesn't take
 * (`src/$id/edit/page.tsx`): a `/` comes earlier in its token. `from` is
 * where the match before it ended, as one token may hold several paths.
 */
function startsMidPath(text: string, from: number, start: number): boolean {
  return /[\\/]/.test(text.slice(from, start).split(TOKEN_BREAK).at(-1)!);
}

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

function parseLinksFromText(lineText: string, pattern: RegExp): ParsedLink[] {
  const links: ParsedLink[] = [];
  pattern.lastIndex = 0;

  let match: RegExpExecArray | null;
  let ended = 0;
  while ((match = pattern.exec(lineText)) !== null) {
    const fullMatch = match[0];
    const startIndex = match.index;
    const midPath = startsMidPath(lineText, ended, startIndex);
    ended = startIndex + fullMatch.length;
    if (midPath) continue;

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
      endIndex: ended,
    });
  }

  return links;
}

export class FilePathLinkProvider implements ILinkProvider {
  constructor(
    private terminal: Terminal,
    private onOpen: (filePath: string, line?: number, col?: number) => void,
    private windows: boolean,
  ) {}

  provideLinks(row: number, callback: (links: ILink[] | undefined) => void): void {
    const buffer = this.terminal.buffer.active;
    if (!buffer.getLine(row - 1)) return callback(undefined);
    const run = readAround(buffer, row, this.terminal.cols, PATH_MAX);

    const links: ILink[] = parseLinksFromText(
      run.text,
      this.windows ? WINDOWS_FILE_PATH_RE : FILE_PATH_RE,
    )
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
