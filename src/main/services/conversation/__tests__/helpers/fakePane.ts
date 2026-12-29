import type { Screen } from '@main/claudeContract/screenReader';
import { NAME } from './fakeSession';

const STOP = /\[ (.+?) \]|^close panel$/g;

/** A session with a mod's pane open over its message box, which takes keys as Claude Code 2.1.358 does. */
export class FakePane {
  /** Each button pressed, by its line. */
  readonly pressed: string[] = [];
  /** What went into the message box in place of the pane. */
  boxed = '';
  isOpen = true;
  /** Runs before the nth Tab (from 1) lands: what happens in the session meanwhile. */
  before: Record<number, () => void> = {};
  isAsking = false;
  private tabs = 0;
  /** The stop Tab came to; -1 before the first. */
  private at = -1;

  /** `hasKeyboard`: the mod opened it as a dialog, which nothing on screen says. */
  constructor(
    public rows: string[],
    public hasKeyboard = false,
  ) {}

  lines(): string[] {
    return this.isOpen ? [...this.rows, 'close panel'] : [];
  }

  private stops() {
    return this.lines().flatMap((text, line) =>
      [...text.matchAll(STOP)].map(({ 0: does, index: x }) => ({ does, text, line, x })),
    );
  }

  screen(): Screen {
    if (this.isAsking) {
      const asked = ['Permission Required: Bash command', '1. Yes', '2. No'];
      const answer = 'Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ';
      return { lines: ['claude: hi', ...asked, answer, ` ${NAME}`], cursor: { x: 0, y: 4 } };
    }
    const above = ['claude: hi', ...this.lines(), 'manual mode on', ` ${NAME}`];
    const lines = [...above, this.boxed ? `$\u00a0 ${this.boxed}` : '$'];
    const stop = this.hasKeyboard ? this.stops()[this.at] : undefined;
    const cursor = stop
      ? { x: stop.x, y: stop.line + 1 }
      : { x: lines.at(-1)!.length, y: lines.length - 1 };
    return { lines, cursor };
  }

  write(keys: string): void {
    if (keys === '\t') this.before[++this.tabs]?.();
    if (keys === '\x18\t') {
      this.hasKeyboard = !this.hasKeyboard;
      this.at = -1;
    } else if (!this.hasKeyboard) this.boxed += keys === '\t' ? '' : keys;
    else if (keys === '\t') this.at = (this.at + 1) % this.stops().length;
    else if (keys === '\r' && this.at >= 0) this.press(this.stops()[this.at]!);
  }

  private press({ does, text }: { does: string; text: string }): void {
    this.pressed.push(text);
    if (does !== 'close panel') return;
    this.isOpen = false;
    this.hasKeyboard = false;
  }
}
