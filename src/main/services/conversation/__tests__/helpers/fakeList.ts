import { parseScreen } from '@main/claudeContract/screenReader';
import type { Panel } from '@shared/panel';
import type { SessionTerminal } from '../../sessionInput';

const NAME = 'parity session';
const TABS = ['All', 'Mine', 'Shared'];

/** Claude Code's list of artifacts, as 2.1.358 takes keys on it: tabs, a search, and its rows by number. */
export class FakeList implements SessionTerminal {
  tab = 0;
  filter = '';
  typed = '';
  /** What was done with a row or a letter key, and to which number typed. */
  readonly done: string[] = [];
  isSearching = false;

  constructor(private readonly titles: string[]) {}

  private rows(): string[] {
    return this.titles.filter((title) => title.includes(this.filter));
  }

  private lines(): string[] {
    const rows = this.rows();
    const asks = `Select with numbers [1-${rows.length}]. Then Enter to submit: ${this.typed}`;
    return [
      'claude: hi',
      ` ${NAME}`,
      `Artifacts ${TABS.map((tab, i) => (i === this.tab ? `${tab} (selected)` : ` ${tab} `)).join(' ')}`,
      `${TABS[this.tab]} tab`,
      this.filter || this.isSearching ? `Search: ${this.filter}` : 'Search artifacts…',
      ...rows.map((title, i) => `${this.isSearching ? '' : `${i + 1}. `}${title}`),
      ...(rows.length || this.isSearching ? [] : [`No artifacts match "${this.filter}"`]),
      ...(rows.length && !this.isSearching ? [asks] : []),
      '/ to search · r to refresh · esc to close',
    ];
  }

  read() {
    const lines = this.lines();
    const y = this.isSearching ? 4 : lines.length - 2;
    return Promise.resolve(parseScreen({ lines, cursor: { x: lines[y]!.length, y } }, NAME));
  }

  async panel(): Promise<Panel> {
    const frame = await this.read();
    if (frame.kind !== 'panel') throw new Error('The list is not open');
    return frame.panel;
  }

  write(keys: string): void {
    if (this.isSearching) {
      if (keys === '\r') this.isSearching = false;
      else this.filter = keys === '\x15' ? '' : this.filter + keys;
    } else if (keys === '/') this.isSearching = true;
    else if (keys === '\x1b[C') this.tab = Math.min(this.tab + 1, TABS.length - 1);
    else if (keys === '\x1b[D') this.tab = Math.max(this.tab - 1, 0);
    else if (keys === '\x7f') this.typed = this.typed.slice(0, -1);
    else if (/^\d$/.test(keys)) this.typed += keys;
    else {
      this.done.push(`${keys === '\r' ? 'enter' : keys} on ${this.typed}`);
      this.typed = '';
    }
  }
}
