import type { Screen } from '@main/claudeContract/screenReader';
import { NAME } from './fakeSession';

/** A stop of the pane by its line and column, as Tab goes through them in Claude Code 2.1.358. */
const STOPS = [
  { does: 'Press me', line: 1, x: 0 },
  { does: 'Start over', line: 1, x: 13 },
  { does: 'close', line: 2, x: 0 },
];

/** A session with a mod's pane open over its message box. */
export class FakePane {
  readonly pressed: string[] = [];
  /** What went into the message box in place of the pane. */
  boxed = '';
  isOpen = true;
  /** A prompt opens with the next Tab. */
  promptComes = false;
  private isAsking = false;
  /** The stop Tab came to; -1 before the first. */
  private at = -1;

  /** `hasKeyboard`: the mod opened it as a dialog, which nothing on screen says. */
  constructor(public hasKeyboard = false) {}

  screen(): Screen {
    if (this.isAsking) {
      const asked = ['Permission Required: Bash command', '1. Yes', '2. No'];
      const answer = 'Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ';
      return { lines: ['claude: hi', ...asked, answer, ` ${NAME}`], cursor: { x: 0, y: 4 } };
    }
    const pane = [`Pressed ${this.pressed.length}`, '[ Press me ] [ Start over ]', 'close panel'];
    const above = ['claude: hi', ...(this.isOpen ? pane : []), 'manual mode on', ` ${NAME}`];
    const lines = [...above, this.boxed ? `$\u00a0 ${this.boxed}` : '$'];
    const stop = this.hasKeyboard ? STOPS[this.at] : undefined;
    const cursor = stop
      ? { x: stop.x, y: stop.line + 1 }
      : { x: lines.at(-1)!.length, y: lines.length - 1 };
    return { lines, cursor };
  }

  write(keys: string): void {
    if (this.promptComes && keys === '\t') this.isAsking = true;
    else if (keys === '\x18\t') {
      this.hasKeyboard = !this.hasKeyboard;
      this.at = -1;
    } else if (!this.hasKeyboard) this.boxed += keys === '\t' ? '' : keys;
    else if (keys === '\t') this.at = (this.at + 1) % STOPS.length;
    else if (keys === '\r' && this.at >= 0) this.press(STOPS[this.at]!.does);
  }

  private press(does: string): void {
    this.pressed.push(does);
    if (does !== 'close') return;
    this.isOpen = false;
    this.hasKeyboard = false;
  }
}
