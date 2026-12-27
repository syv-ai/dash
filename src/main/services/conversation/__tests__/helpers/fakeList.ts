import { parseScreen, type Screen } from '@main/claudeContract/screenReader';
import type { Panel } from '@shared/conversation/panel';
import type { SessionTerminal } from '../../sessionInput';
import { NAME } from './fakeSession';

const TABS = ['All', 'Mine', 'Shared'];

/** Claude Code's list of artifacts, as 2.1.358 takes keys on it: tabs, a search, and its rows by number. */
export class FakeList implements SessionTerminal {
  tab = 0;
  filter = '';
  typed = '';
  /** What was done with a row or a letter key, and to which number typed. */
  readonly done: string[] = [];
  isSearching = false;
  /** The row whose menu is open over the list. */
  menuOf: string | null = null;

  /** `shared`: what the tab of that name holds, where it isn't what the others do. */
  constructor(
    private readonly titles: string[],
    private readonly shared = titles,
    /** Its search opens with any letter, as the list of sessions' does, and starts anew. */
    private readonly isSearchedByTyping = false,
  ) {}

  private rows(): string[] {
    const titles = TABS[this.tab] === 'Shared' ? this.shared : this.titles;
    return titles.filter((title) => title.includes(this.filter));
  }

  private lines(): string[] {
    const rows = this.rows();
    const asks = `Select with numbers [1-${rows.length}]. Then Enter to submit: ${this.typed}`;
    return [
      'claude: hi',
      ` ${NAME}`,
      `Artifacts ${TABS.map((tab, i) => (i === this.tab ? `${tab} (selected)` : ` ${tab} `)).join(' ')}`,
      `${TABS[this.tab]} tab`,
      this.filter || this.isSearching
        ? `Search: ${this.filter}`
        : this.isSearchedByTyping
          ? 'type to search'
          : 'Search artifacts…',
      ...rows.map((title, i) => `${this.isSearching ? '' : `${i + 1}. `}${title}`),
      ...(rows.length || this.isSearching ? [] : [`No artifacts match "${this.filter}"`]),
      ...(rows.length && !this.isSearching ? [asks] : []),
      ...(!rows.length && !this.isSearching && this.isSearchedByTyping
        ? ['Nothing to select. Escape to cancel:']
        : []),
      this.isSearchedByTyping ? 'esc to close' : '/ to search · r to refresh · esc to close',
    ];
  }

  private menu(title: string): string[] {
    const over = this.lines().filter((line) => !/^(?:Select with|\/ to search)/.test(line));
    return [
      ...over.map((line) => line.replace(/^\d+\. /, '⧉ ')),
      `Actions for ${title}`,
      '1. Attach',
      '2. Copy link',
      'Select with numbers [1-2]. Then Enter to submit or Escape to cancel:',
      '↑/↓ to navigate · enter to select · esc to go back',
    ];
  }

  screen(): Screen {
    const lines = this.menuOf === null ? this.lines() : this.menu(this.menuOf);
    const y = this.isSearching ? 4 : lines.length - 2;
    return { lines, cursor: { x: lines[y]!.length, y } };
  }

  read() {
    return Promise.resolve(parseScreen(this.screen(), NAME));
  }

  async panel(): Promise<Panel> {
    const frame = await this.read();
    if (frame.kind !== 'panel') throw new Error('The list is not open');
    return frame.panel;
  }

  write(keys: string): void {
    if (this.menuOf !== null) {
      if (keys === '\x1b') this.menuOf = null;
    } else if (this.isSearching) {
      if (keys === '\r') this.isSearching = false;
      else this.filter = keys === '\x15' ? '' : this.filter + keys;
    } else if (this.isSearchedByTyping && /^\p{L}/u.test(keys)) {
      this.isSearching = true;
      this.filter = keys;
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
