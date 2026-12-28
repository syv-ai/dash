import { Terminal, type IBufferLine } from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';

const SCROLLBACK = 1000;

/** The rows on screen as plain text, a wrapped line as one, trailing blank ones cut. */
export interface TerminalScreen {
  lines: string[];
  cols: number;
  /** `y` is an index into `lines`, or past them; `x` one into that line's characters. */
  cursor: { x: number; y: number };
}

const graphemes = new Intl.Segmenter();
/** Two columns to what draws it; xterm's own widths are older than most emoji. */
const EMOJI = /\p{Emoji_Presentation}|\ufe0f/u;

/**
 * How many characters of `line` stand before the column `x`, as what draws it
 * counts columns: a joined emoji (a family) is two there, where xterm gives
 * each of its parts a cell.
 */
function charactersBefore(line: IBufferLine, x: number): number {
  let cell = 0;
  let column = 0;
  const text = line.translateToString(false);
  for (const { segment, index } of graphemes.segment(text)) {
    if (column >= x) return index;
    column += EMOJI.test(segment) ? 2 : line.getCell(cell)?.getWidth() || 1;
    for (let drawn = 0; drawn < segment.length; ) {
      const at = line.getCell(cell);
      drawn += at?.getChars().length || 1;
      cell += at?.getWidth() || 1;
    }
  }
  return text.length;
}

/**
 * Headless xterm mirror of a PTY's output, owned by main (the VS Code pty-host
 * pattern): what the terminal looks like, serialized on every (re)attach and
 * persisted on kill/quit. Renderer-side saves raced the reload they survived.
 */
export class TerminalMirror {
  private term: Terminal;
  private addon: SerializeAddon;

  constructor(cols: number, rows: number, { scrolls = true } = {}) {
    const scrollback = scrolls ? SCROLLBACK : 0;
    this.term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
    this.addon = new SerializeAddon();
    // SerializeAddon is typed against the renderer Terminal; headless exposes
    // the same surface the addon needs.
    this.term.loadAddon(this.addon as never);
  }

  write(data: string): void {
    this.term.write(data);
  }

  resize(cols: number, rows: number): void {
    this.term.resize(cols, rows);
  }

  /** Flush the async parse queue, then serialize buffer + styles. */
  serialize(): Promise<string> {
    return new Promise((resolve) => {
      this.term.write('', () => resolve(this.addon.serialize()));
    });
  }

  /** Serialize without flushing, for quit, where an async flush would race exit (may miss a chunk). */
  serializeNow(): string {
    return this.addon.serialize();
  }

  /**
   * The buffer's last `lastLines` lines as plain text, wrapped rows joined. The
   * way to read a raw TUI stream (`claude logs` repaints with no newlines).
   */
  toPlainText(lastLines: number): Promise<string> {
    return new Promise((resolve) => {
      this.term.write('', () => {
        const buf = this.term.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < buf.length; i++) {
          const line = buf.getLine(i);
          if (!line) continue;
          // Trim only at a real line end: a row that wraps into the next one
          // keeps its trailing cells, or a space on its last column is lost.
          const text = line.translateToString(!buf.getLine(i + 1)?.isWrapped);
          if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
          // A full-screen TUI leaves empty rows between its output and the input
          // box; keep one so they don't use up the caller's line budget.
          else if (text.trim() === '' && lines.length > 0 && lines[lines.length - 1]!.trim() === '')
            continue;
          else lines.push(text);
        }
        while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
        resolve(lastLines > 0 ? lines.slice(-lastLines).join('\n') : '');
      });
    });
  }

  /** What the screen shows, once every chunk written so far is drawn. */
  screen(): Promise<TerminalScreen> {
    return new Promise((resolve) => {
      this.term.write('', () => {
        const buf = this.term.buffer.active;
        const lines: string[] = [];
        const cursor = { x: 0, y: 0 };
        for (let row = 0; row < this.term.rows; row++) {
          const line = buf.getLine(buf.baseY + row);
          const isWrapped = line?.isWrapped === true && lines.length > 0;
          const text = line?.translateToString(!buf.getLine(buf.baseY + row + 1)?.isWrapped) ?? '';
          if (row === buf.cursorY) {
            cursor.y = isWrapped ? lines.length - 1 : lines.length;
            const before = line ? charactersBefore(line, buf.cursorX) : 0;
            cursor.x = before + (isWrapped ? lines[lines.length - 1]!.length : 0);
          }
          if (isWrapped) lines[lines.length - 1] += text;
          else lines.push(text);
        }
        while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
        resolve({ lines, cols: this.term.cols, cursor });
      });
    });
  }

  dims(): { cols: number; rows: number } {
    return { cols: this.term.cols, rows: this.term.rows };
  }

  dispose(): void {
    this.term.dispose();
  }
}
