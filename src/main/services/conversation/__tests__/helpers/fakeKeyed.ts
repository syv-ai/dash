import type { Screen } from '@main/claudeContract/screenReader';
import { NAME } from './fakeSession';

/** How long a key takes to show: longer than a click after a click. */
const LAG_MS = 60;
const BUTTONS = ['Accept', 'Decline'];

/** A panel worked with keys that is slow to draw them: a list, or an MCP server's forms, one after another. */
export class FakeKeyed {
  /** Called as it draws. */
  onOutput = () => {};
  /** What was done, and where: only this says what a key landed on. */
  readonly log: string[] = [];
  at = 0;
  button = 0;
  form = 1;
  slider = 3;
  /** What each form asks, in turn. */
  asks = ['Say hello?', 'Delete everything?'];

  constructor(readonly kind: 'list' | 'form' | 'slider') {}

  private get rows(): string[] {
    return Array.from({ length: this.kind === 'form' ? 3 : 9 }, (_, i) => `row ${i}`);
  }

  screen(): Screen {
    const said = ['claude: hi'];
    if (this.kind === 'slider') {
      const lines = [...said, ` ${NAME}`, 'Window', `Size: ${this.slider}k, ${this.slider} of 9`];
      return { lines: [...lines, '←/→ to adjust · esc to close'], cursor: { x: 0, y: 3 } };
    }
    if (this.kind === 'list') {
      const rows = this.rows.map((row) => `off: ${row}`);
      const lines = [...said, ` ${NAME}`, 'Things', ...rows, '↑/↓ to navigate · esc to close'];
      return { lines, cursor: { x: 0, y: 3 + this.at } };
    }
    const isOnButtons = this.at === this.rows.length;
    const lines = [
      ...said,
      'MCP server “parity” requests your input',
      this.asks[this.form - 1]!,
      ...this.rows.map((row, i) => `${i === this.at ? '❯' : ' '} ${row} : Yes`),
      ` ${BUTTONS.map((b, i) => (isOnButtons && i === this.button ? `${b} (selected)` : b)).join('  ')}`,
      '↑/↓ to navigate · esc to cancel',
      ` ${NAME}`,
    ];
    return { lines, cursor: { x: 0, y: 3 + this.at } };
  }

  write(keys: string): void {
    setTimeout(() => {
      this.take(keys);
      this.onOutput();
    }, LAG_MS);
  }

  private take(keys: string): void {
    const isOnButtons = this.kind === 'form' && this.at === this.rows.length;
    const by = { '\x1b[A': -1, '\x1b[B': 1, '\x1b[D': -1, '\x1b[C': 1 }[keys];
    if (keys === '\x1b[A' || keys === '\x1b[B') {
      const last = this.kind === 'form' ? this.rows.length : this.rows.length - 1;
      this.at = Math.min(Math.max(this.at + by!, 0), last);
    } else if (by && this.kind === 'slider') this.slider += by;
    else if (by && isOnButtons) this.button = Math.min(Math.max(this.button + by, 0), 1);
    else if (keys === '\r' && isOnButtons) {
      this.log.push(`${BUTTONS[this.button]} form ${this.form++}`);
      this.at = 0;
      this.button = 0;
    } else this.log.push(`${keys === ' ' ? 'space' : keys} on ${this.rows[this.at]}`);
  }
}
