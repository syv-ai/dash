import { caught } from '@shared/caught';
import { withoutControlChars } from '@shared/controlText';
import type { Dock, PanelAction } from '@shared/dock';
import { chordBytes, isKeyed, isLeftByEditor, takesChord, type Panel } from '@shared/panel';
import { isDrawn, parseScreen, type Frame, type Screen } from '@main/claudeContract/screenReader';
import {
  answerPrompt,
  cancelPanel,
  cycleMode,
  enterText,
  inked,
  InputRefused,
  interruptTurn,
  isSamePrompt,
  pressKeys,
  sendMessage,
  type SessionTerminal,
} from './sessionInput';

/** A redraw's chunks come closer together than this. */
const QUIET_MS = 120;
/** A screen Dash can't read may only be half drawn, so it stands this long before it shows. */
const UNREAD_QUIET_MS = 800;
/** Output that never pauses is read this often all the same. */
const LONGEST_WAIT_MS = 1000;
/** Between two reads of the screen, for the keys just written to show. */
const READ_PAUSE_MS = 100;
const READ_LIMIT_MS = 3000;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const PLACEHOLDER = /\[(?:Pasted text|Image) #\d+/;
const PASTED_TEXT = /\[Pasted text #\d+(?: \+(\d+) lines)?\]/g;
/** Messages kept to put back in place of their placeholders: more than are ever queued at once. */
const SENT_KEPT = 20;

const lineBreaks = (text: string) => text.split('\n').length - 1;

/** What a session tells its dock, and asks it. */
interface SessionHooks {
  onOutput: () => void;
  onExit: () => void;
  /** False once the dock closed: nothing is to be attached any more. */
  isWanted: () => boolean;
}

/** The session behind a conversation, as its dock needs it. */
export interface DockSession {
  /**
   * Starts it if it must and attaches, calling `onOutput` at each change of its
   * screen: `attached`; `switching`, when it can't be read yet; or `closed`
   * when `close` came first or the person declined to trust its folder.
   */
  open(hooks: SessionHooks): Promise<'attached' | 'switching' | 'closed'>;
  close(): void;
  screen(): Promise<Screen | null>;
  write(keys: string): void;
  /** The name Claude Code writes by its message box. */
  name(): string | null;
}

/** One task's dock: what its session's screen ends in, and the person's input to it, one at a time. */
export class SessionDock {
  private dock: Dock = { kind: 'starting' };
  private rev = 0;
  private opening: Promise<void> | null = null;
  /** Its client was taken away to be attached again while an attach was under way. */
  private mustReopen = false;
  private closed = false;
  private changedAt = 0;
  private unreadSince: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The input queued last; the screen shows Dash's own keys while any runs, so none of it is published. */
  private last: Promise<unknown> = Promise.resolve();
  private inputs = 0;
  /** An interrupt may give the message back, in Claude Code's box; whatever else is in there isn't the person's. */
  private mayGiveBack = false;
  /** Attached again for a prompt its editor left half drawn; once, or one that stays so would loop. */
  private hasRedrawn = false;
  /** Claude Code shows a long paste as a placeholder; what those stand for, the latest last. */
  private sent: string[] = [];

  constructor(
    private readonly session: DockSession,
    private readonly publish: (dock: Dock) => void,
    private readonly onUnread: (panel: Panel) => void,
  ) {}

  get state(): Dock {
    return this.dock;
  }

  /** Attach, unless that is under way. */
  open(): Promise<void> {
    // After `opening` is set: the first thing an attach does is take its last client away (`lost`).
    this.opening ??= Promise.resolve()
      .then(() => this.attach())
      .finally(() => {
        this.opening = null;
        if (!this.mustReopen) return;
        this.mustReopen = false;
        void this.open();
      });
    return this.opening;
  }

  /** Its client was taken away by a restart, to be attached to what comes. An attach under way may be past that. */
  reopen(): void {
    if (this.opening) this.mustReopen = true;
    else void this.open();
  }

  private async attach(): Promise<void> {
    if (this.closed) return;
    // One that waits to switch tries at each listing, and reads as waiting all along.
    if (this.dock.kind !== 'switching') this.show({ kind: 'starting' });
    try {
      const outcome = await this.session.open({
        onOutput: () => this.changed(),
        onExit: () => this.detached(),
        isWanted: () => !this.closed,
      });
      if (outcome === 'switching') this.show({ kind: 'switching' });
      // Switched over: a later listing is not to attach it again.
      else if (this.dock.kind === 'switching') this.show({ kind: 'starting' });
      if (outcome === 'closed') this.detached();
    } catch (err) {
      caught('conversation.open', err);
      this.detached(err instanceof Error ? err.message : String(err));
    }
  }

  close(): void {
    this.closed = true;
    this.forgetOutput();
    this.session.close();
  }

  /** Its client was taken away. Under way to another, its own start did that and goes on by itself. */
  lost(): void {
    if (!this.opening) return this.detached();
    this.forgetOutput();
    this.show({ kind: 'starting' });
  }

  private detached(problem: string | null = null): void {
    this.forgetOutput();
    this.show({ kind: 'detached', problem });
  }

  send(text: string): Promise<void> {
    const message = withoutControlChars(text);
    return this.input(async (terminal) => {
      this.mayGiveBack = false;
      this.sent = [...this.sent, message].slice(-SENT_KEPT);
      await sendMessage(terminal, message);
      // What was given back went out of the box for it: the same words given back again are news.
      if (this.dock.kind === 'compose') this.show({ ...this.dock, draft: '' });
    });
  }

  act(rev: number, action: PanelAction): Promise<void> {
    return this.input(async (terminal) => {
      if (this.dock.kind !== 'panel' || this.dock.rev !== rev || this.rev !== rev) {
        throw new InputRefused('STALE');
      }
      await perform(terminal, this.dock.panel, action);
      // Answered: the next is another, even one that reads the same.
      if (action.do === 'pick' || action.do === 'enter') this.rev++;
    });
  }

  interrupt(): Promise<void> {
    return this.input(async (terminal) => {
      this.mayGiveBack = true;
      await interruptTurn(terminal);
    });
  }

  cycleMode(): Promise<void> {
    return this.input(cycleMode);
  }

  private input(work: (terminal: SessionTerminal) => Promise<void>): Promise<void> {
    const terminal: SessionTerminal = {
      read: () => this.settled(),
      write: (keys) => this.session.write(keys),
    };
    this.inputs++;
    const done = this.last
      .then(() => work(terminal))
      .finally(async () => {
        this.inputs--;
        await this.refresh();
      });
    // The caller has the failure; the next input goes on after it.
    this.last = Promise.allSettled([done]);
    return done;
  }

  /** The screen once it has stopped changing. */
  private async settled(): Promise<Frame> {
    const until = Date.now() + READ_LIMIT_MS;
    await pause(READ_PAUSE_MS);
    while (Date.now() - this.changedAt < QUIET_MS && Date.now() < until) await pause(20);
    const frame = await this.frame();
    if (!frame) throw new InputRefused('GONE');
    return frame;
  }

  private async frame(): Promise<Frame | null> {
    const screen = await this.session.screen();
    const name = this.session.name();
    return screen && isDrawn(screen, name) ? parseScreen(screen, name) : null;
  }

  private changed(): void {
    this.changedAt = Date.now();
    this.unreadSince ??= this.changedAt;
    this.readIn(QUIET_MS);
  }

  private readIn(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    const left = (this.unreadSince ?? Date.now()) + LONGEST_WAIT_MS - Date.now();
    this.timer = setTimeout(() => void this.refresh(), Math.max(0, Math.min(ms, left)));
  }

  private forgetOutput(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unreadSince = null;
  }

  private async refresh(): Promise<void> {
    if (this.inputs > 0 || this.closed) return;
    const frame = await this.frame().catch((err: unknown) => {
      caught('conversation.readScreen', err);
      return null;
    });
    // Input that began meanwhile types on the screen this was read from.
    if (!frame || this.inputs > 0 || this.closed) return;
    const quiet = Date.now() - this.changedAt;
    const isUnread = frame.kind === 'panel' && frame.panel.fidelity === 'plain';
    if (isUnread && quiet < UNREAD_QUIET_MS) {
      this.unreadSince = null;
      return this.readIn(UNREAD_QUIET_MS - quiet);
    }
    this.unreadSince = null;
    const isHalfDrawn = frame.kind === 'panel' && isLeftByEditor(frame.panel);
    if (isHalfDrawn && !this.hasRedrawn) {
      this.hasRedrawn = true;
      return this.open();
    }
    if (!isHalfDrawn) this.hasRedrawn = false;
    this.show(this.dockOf(frame));
  }

  private dockOf(frame: Frame): Dock {
    if (frame.kind === 'compose') {
      const { busy, mode, promptComing, draft } = frame;
      return {
        kind: 'compose',
        busy,
        mode,
        promptComing,
        draft: this.mayGiveBack ? this.givenBack(draft) : '',
      };
    }
    const { panel } = frame;
    const { dock } = this;
    const isSame =
      dock.kind === 'panel' &&
      dock.rev === this.rev &&
      isSamePrompt(dock.panel, panel) &&
      isKeyed(dock.panel) === isKeyed(panel);
    if (!isSame) {
      this.rev++;
      if (panel.fidelity === 'plain') this.onUnread(panel);
    }
    return { kind: 'panel', rev: this.rev, panel };
  }

  /** The box's text in the person's own words. A placeholder says how many line breaks its paste had. */
  private givenBack(draft: string): string {
    // The box wraps long lines, so a message that is all of it comes back as it was sent.
    const whole = this.sent.filter((text) => inked(text) === inked(draft)).at(-1);
    if (draft && whole) return whole;
    const left = [...this.sent];
    const words = draft.replace(PASTED_TEXT, (placeholder, breaks = '0') => {
      const at = left.map(lineBreaks).lastIndexOf(Number(breaks));
      return at < 0 ? placeholder : left.splice(at, 1)[0]!;
    });
    return PLACEHOLDER.test(words) ? (this.sent.at(-1) ?? draft) : words;
  }

  private show(dock: Dock): void {
    if (this.closed || JSON.stringify(dock) === JSON.stringify(this.dock)) return;
    this.dock = dock;
    this.publish(dock);
  }
}

/** Text for a panel's own line, which takes no line break. */
const onOneLine = (text: string) =>
  withoutControlChars(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

function perform(terminal: SessionTerminal, panel: Panel, action: PanelAction): Promise<void> {
  switch (action.do) {
    case 'pick': {
      const { keys, note } = action;
      const offered = panel.items.flatMap((item) => (item.kind === 'option' ? [item.key] : []));
      if (!keys.every((key) => offered.includes(key))) throw new InputRefused('STALE');
      return answerPrompt(terminal, panel, { keys, note: note && onOneLine(note) });
    }
    case 'enter':
      return enterText(terminal, panel, onOneLine(action.text));
    case 'cancel':
      return isKeyed(panel)
        ? pressKeys(terminal, panel, ['\x1b'], () => true)
        : cancelPanel(terminal, panel);
    case 'press': {
      const keys = chordBytes(action.chord);
      if (!keys) throw new InputRefused('NOT_TAKEN');
      return pressKeys(terminal, panel, keys, (now) => takesChord(now, action.chord));
    }
    case 'type':
      return pressKeys(terminal, panel, [onOneLine(action.text)]);
  }
}
