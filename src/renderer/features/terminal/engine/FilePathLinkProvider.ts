import type { Terminal, ILinkProvider, ILink } from '@xterm/xterm';
import { readAround } from './bufferRun';
import { pathEnd, pathsIn } from './pathsInText';

/** The longest path worth linking: Linux's PATH_MAX (macOS's is 1024). */
const PATH_MAX = 4096;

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

    const links: ILink[] = pathsIn(run.text, this.windows)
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
