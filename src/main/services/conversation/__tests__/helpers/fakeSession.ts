import { parseScreen, type Screen } from '@main/claudeContract/screenReader';
import type { Panel } from '@shared/conversation/panel';
import { InputRefused, type SessionTerminal } from '../../sessionInput';

export const NAME = 'a task';
const ASKED = ['Permission Required: Bash command', '1. Yes', '2. No'];

/** A stand-in for Claude Code that draws its screens as it does, and takes keys where its focus is. */
export class FakeSession implements SessionTerminal {
  draft = '';
  busy = false;
  prompt: { typed: string; note: string | null } | null = null;
  /** An open list, by the row its cursor is on. */
  list: number | null = null;
  /** A command's panel that stays open after an answer; it may say it is busy, or have its keyboard on its tabs. */
  setting: { chosen: number; typed: string; says: string | null; onTabs: boolean } | null = null;
  /** What an answer in it comes to. */
  settles: (picked: number) => void = (picked) => (this.setting!.chosen = picked);
  sent: string[] = [];
  /** Messages that wait for the turn: Up takes them back. */
  queued: string[] = [];
  answered: { typed: string; note: string | null }[] = [];
  /** Runs before the nth write (from 1) lands: what happens in the session meanwhile. */
  before: Record<number, () => void> = {};
  /** Keys that never arrive. */
  deaf = false;
  /** What the next Enter in the message box completes the draft to, in place of sending it. */
  completes: string | null = null;
  /** Shows a paste of over two line breaks as a placeholder, as Claude Code does. */
  collapses = false;
  /** Words that never reach the box. */
  loses = '';
  pastes: string[] = [];
  /** What it suggests past the cursor, whatever is in the box; Enter doesn't send it. */
  suggests = '';
  /** Prompts that follow at once, each like the one answered. */
  following = 0;
  /** Its second option asks for the answer in words, as a question's last does. */
  asksOwn = false;
  /** Gone with the next Enter it takes: nothing is there to read after. */
  leaves = false;
  isGone = false;
  private writes = 0;
  private placeholders = 0;

  open() {
    this.prompt = { typed: '', note: null };
  }

  private listed(): string[] {
    const rows = ['first', 'second'].map((row, at) => `${at === this.list ? 'on' : 'off'}: ${row}`);
    return ['claude: hi', ` ${NAME}`, 'Things', ...rows, '↑/↓ to navigate · esc to close'];
  }

  openSetting(state: Partial<NonNullable<FakeSession['setting']>> = {}) {
    this.setting = { chosen: 1, typed: '', says: null, onTabs: false, ...state };
  }

  private settingScreen({ chosen, typed, says, onTabs }: NonNullable<FakeSession['setting']>) {
    const mark = (key: number) => (key === chosen ? '(selected) ' : '');
    const answer = `Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ${typed}`;
    const lines = [
      ...['claude: hi', ` ${NAME}`, 'Data  Sharing (selected)  Other', 'Sharing tab'],
      ...(says ? [says] : [`1. ${mark(1)}Share: ON`, `2. ${mark(2)}Share: OFF`, answer]),
      `${onTabs ? '↓ to navigate · ' : ''}enter to confirm · esc to cancel`,
    ];
    return { lines, cursor: { x: 0, y: onTabs ? 2 : lines.length - 2 } };
  }

  private takeInSetting(keys: string) {
    const setting = this.setting!;
    if (keys === '\x1b') this.setting = null;
    else if (keys === '\x1b[B') setting.onTabs = false;
    else if (setting.onTabs) return;
    else if (keys === '\r') {
      const picked = Number(setting.typed);
      setting.typed = '';
      if (picked) this.settles(picked);
    } else setting.typed = keys === '\x7f' ? setting.typed.slice(0, -1) : setting.typed + keys;
  }

  screen(): Screen {
    if (this.setting) return this.settingScreen(this.setting);
    const lines = this.lines();
    if (this.list !== null) return { lines, cursor: { x: 0, y: this.list + 3 } };
    const last = lines.length - 1;
    const x = lines[last]!.length;
    if (!this.takesAnswer() && this.suggests)
      lines[last] = `${lines[last]!.padEnd(3)}${this.suggests}`;
    return { lines, cursor: { x, y: last } };
  }

  /** Whether the open prompt has the keyboard: text in the message box keeps it. */
  private takesAnswer(): boolean {
    return this.prompt !== null && !this.draft;
  }

  private lines(): string[] {
    if (this.list !== null) return this.listed();
    const { prompt } = this;
    if (!prompt || !this.takesAnswer()) {
      const canInterrupt = this.busy && !this.draft;
      const mode = `manual mode on${canInterrupt ? '  ·  esc to interrupt' : ''}`;
      const [first = '', ...rest] = this.draft.split('\n');
      const queued = this.queued.length ? ['Queued  ·  ctrl+x ctrl+s to send now'] : [];
      const behind = prompt ? [...ASKED, 'Send or clear your message to answer'] : [];
      const above = ['claude: hi', ...behind, ...queued, mode, ` ${NAME}`];
      return [...above, first ? `$\u00a0 ${first}` : '$', ...rest];
    }
    const answer =
      prompt.note === null
        ? [
            `Select with numbers [1-2]. Then Enter to submit or Escape to cancel: ${prompt.typed}`,
            'tab to amend · esc to cancel',
          ]
        : [
            'Enter text for option 1 (Yes), or Escape for the list.',
            `Text: ${prompt.note}`,
            'esc to go back',
          ];
    return ['claude: hi', ...ASKED, ...answer, ` ${NAME}`];
  }

  frame() {
    return parseScreen(this.screen(), NAME);
  }

  read() {
    if (this.isGone) return Promise.reject(new InputRefused('GONE'));
    return Promise.resolve(this.frame());
  }

  panel(): Panel {
    const frame = this.frame();
    if (frame.kind !== 'panel') throw new Error('No prompt is open');
    return frame.panel;
  }

  write(keys: string) {
    this.before[++this.writes]?.();
    if (this.deaf) return;
    const prompt = this.takesAnswer() ? this.prompt : null;
    if (this.setting) this.takeInSetting(keys);
    else if (this.list !== null) {
      if (keys === '\x1b') this.list = null;
      if (keys === '\x1b[B') this.list = 1;
      if (keys === '\x1b[A') this.list = 0;
    } else if (keys === '\r') {
      this.isGone = this.leaves;
      if (this.asksOwn && prompt?.typed.includes('2') && prompt.note === null) prompt.note = '';
      else if (prompt) {
        this.answered.push(prompt);
        this.prompt = null;
        if (this.following-- > 0) this.open();
      } else if (this.completes !== null) {
        this.draft = this.completes;
      } else {
        this.sent.push(this.draft);
        this.draft = '';
      }
    } else if (keys === '\x1b[A') {
      // With nothing queued it recalls a prompt.
      this.draft = this.queued.join('\n') || 'an old prompt';
      this.queued = [];
    } else if (keys === '\x1b') {
      this.busy = false;
      this.prompt = null;
    } else if (keys === '\x15' && prompt) prompt.note = '';
    else if (keys === '\x7f' && prompt) prompt.typed = prompt.typed.slice(0, -1);
    else if (keys === '\x15') this.draft = this.draft.replace(/(^|\n)[^\n]+$|\n$/, '$1');
    else if (keys === '\t' && prompt) prompt.note = '';
    else if (prompt?.note !== null && prompt) prompt.note += keys;
    else if (prompt) prompt.typed += keys;
    else this.draft += this.taken(keys);
  }

  private taken(keys: string): string {
    // As a terminal reads it: up to the first end marker, wherever that came from.
    // eslint-disable-next-line no-control-regex -- the paste's own markers
    return keys.replace(/\x1b\[200~([^]*?)\x1b\[201~/g, (_, paste: string) => {
      this.pastes.push(paste);
      const breaks = paste.split('\n').length - 1;
      return this.collapses && breaks > 2
        ? `[Pasted text #${++this.placeholders} +${breaks} lines]`
        : paste.replace(this.loses, '');
    });
  }
}
