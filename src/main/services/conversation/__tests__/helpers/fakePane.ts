import type { Screen } from '@main/claudeContract/screenReader';
import { NAME } from './fakeSession';

/** Its buttons, its fields (`<name>`), and the line that closes it. */
const STOP = /\[ .+? \]|<[^<>]+>|^close panel$/g;
/** Between two keys of those that waited out a stall. */
const KEY_MS = 60;

/** A session with a mod's pane open over its message box, which takes keys as Claude Code 2.1.358 does. */
export class FakePane {
  /** Each stop Enter was pressed on, by its line. */
  readonly pressed: string[] = [];
  /** What is in the message box, and what went out from there. */
  boxed = '';
  readonly sent: string[] = [];
  /** What the box suggests, which a Tab there takes. */
  suggests = '';
  isOpen = true;
  /** Runs before the nth Tab (from 1) lands: what happens in the session meanwhile. */
  before: Record<number, () => void> = {};
  isAsking = false;
  /** The stop it starts at as it is given the keyboard; -1 for none. */
  startsAt = -1;
  /** Until then no key lands. */
  private stalledTo = 0;
  private onLanded = () => {};
  private tabs = 0;
  /** The stop that has the keyboard; -1 for none yet. */
  private at = -1;

  /** `hasKeyboard`: the mod opened it as a dialog, which nothing on screen says. */
  constructor(
    public rows: string[],
    public hasKeyboard = false,
  ) {}

  /** Takes no key for `ms`, then those that waited one after another, telling of each. */
  stall(ms: number, onLanded: () => void): void {
    this.stalledTo = Date.now() + ms;
    this.onLanded = onLanded;
  }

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
    const box = this.boxed ? `$\u00a0 ${this.boxed}` : '$';
    const isSuggesting = !this.boxed && !!this.suggests;
    const lines = [...above, isSuggesting ? `$\u00a0 ${this.suggests}` : box];
    const stop = this.hasKeyboard ? this.stops()[this.at] : undefined;
    const cursor = stop
      ? { x: stop.x, y: stop.line + 1 }
      : { x: isSuggesting ? 3 : box.length, y: lines.length - 1 };
    return { lines, cursor };
  }

  write(keys: string): void {
    if (Date.now() >= this.stalledTo) return this.take(keys);
    const inMs = this.stalledTo - Date.now();
    this.stalledTo += KEY_MS;
    setTimeout(() => {
      this.take(keys);
      this.onLanded();
    }, inMs);
  }

  private take(keys: string): void {
    if (keys === '\t') this.before[++this.tabs]?.();
    if (keys === '\x18\t') {
      this.hasKeyboard = this.isOpen && !this.hasKeyboard;
      this.at = this.startsAt;
    } else if (!this.hasKeyboard) this.takeInBox(keys);
    else if (keys === '\t') this.at = (this.at + 1) % this.stops().length;
    else if (keys === '\r' && this.at >= 0) this.press(this.stops()[this.at]!);
  }

  private takeInBox(keys: string): void {
    if (keys === '\t') this.boxed ||= this.suggests;
    else if (keys === '\r') {
      if (this.boxed) this.sent.push(this.boxed);
      this.boxed = '';
    } else if (keys === '\x15') this.boxed = '';
    else if (keys !== '\x0b') this.boxed += keys;
  }

  private press({ does, text }: { does: string; text: string }): void {
    this.pressed.push(text);
    if (does !== 'close panel') return;
    this.isOpen = false;
    this.hasKeyboard = false;
  }
}
