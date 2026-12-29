import { caught } from '@shared/caught';
import type { Dock, PanelAction } from '@shared/conversation/dock';
import type { Message } from '@shared/message';
import type { PaneButton } from '@shared/conversation/pane';
import { isLeftByEditor, type Panel } from '@shared/conversation/panel';
import {
  isDrawn,
  isPassing,
  parseScreen,
  type Frame,
  type Screen,
} from '@main/claudeContract/screenReader';
import { isAnswer, perform } from './panelActions';
import { followsAs, outcomeOf } from './samePanel';
import { SentMessages } from './sentMessages';
import {
  cycleMode,
  InputRefused,
  interruptTurn,
  leaveBoxEmpty,
  pressInPane,
  sendMessage,
  showTab,
  takeBackQueued,
  type SessionTerminal,
} from './sessionInput';
import { TabCounts } from './tabCounts';

/** A redraw's chunks come closer together than this. */
const QUIET_MS = 120;
/** The same where a screen read too early does no harm. */
const BRIEFLY_QUIET_MS = 40;
/** A screen Dash can't read may only be half drawn, so it stands this long before it shows. */
const UNREAD_QUIET_MS = 800;
/** A panel that is only on its way (half drawn, "Loading…") is waited for this long, and then shows as it is. */
const HELD_MAX_MS = 2000;
/** Output that never pauses is read this often all the same. */
const LONGEST_WAIT_MS = 1000;
/** Between two reads of the screen, for the keys just written to show. */
const READ_PAUSE_MS = 100;
const READ_LIMIT_MS = 3000;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  /** When keys were last written or the screen last read: what is looked for next takes a moment to show. */
  private lookedAt = 0;
  private unreadSince: number | null = null;
  /** Since when what is on screen waits to be shown, for it to become the panel it is on its way to. */
  private heldSince: number | null = null;
  /** The answer just given on a panel that may stay open: what came of it shows with the next read. */
  private answered: { panel: Panel; keys: readonly string[] } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The input queued last; the screen shows Dash's own keys while any runs, so none of it is published. */
  private last: Promise<unknown> = Promise.resolve();
  private inputs = 0;
  private readonly sent = new SentMessages();
  private readonly counts = new TabCounts();
  /** Attached again for a prompt its editor left half drawn; once, or one that stays so would loop. */
  private hasRedrawn = false;
  /** What could not be taken out of Claude Code's box: tried again only once it holds something else. */
  private stuck = '';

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

  send(message: Message): Promise<void> {
    return this.input(async (terminal) => {
      this.sent.keep(message);
      await sendMessage(terminal, message);
      // What was given back went out of the box for it: the same words given back again are news.
      if (this.dock.kind === 'compose') this.show({ ...this.dock, draft: '', pasted: [] });
    });
  }

  act(rev: number, action: PanelAction): Promise<void> {
    return this.input(async (terminal) => {
      if (this.dock.kind !== 'panel' || this.dock.rev !== rev || this.rev !== rev) {
        throw new InputRefused('STALE');
      }
      const { panel } = this.dock;
      await perform(terminal, panel, action);
      if (!isAnswer(action)) return;
      // Answered: the next is another, even one that reads the same.
      if (panel.isPrompt) this.rev++;
      else {
        await this.passed();
        this.answered = { panel, keys: action.do === 'pick' ? action.keys : [] };
      }
    });
  }

  /** Waits while a panel says it saves or loads something. */
  private async passed(): Promise<void> {
    const until = Date.now() + HELD_MAX_MS;
    for (;;) {
      await this.quiet();
      // One whose session goes away with the answer has nothing more to say.
      const frame = await this.frame();
      if (frame?.kind !== 'panel' || !isPassing(frame.panel) || Date.now() > until) return;
    }
  }

  interrupt(): Promise<void> {
    return this.input(async (terminal) => {
      this.sent.expectBack();
      await interruptTurn(terminal);
    });
  }

  takeBack(): Promise<void> {
    return this.input(async (terminal) => {
      this.sent.expectBack();
      await takeBackQueued(terminal);
    });
  }

  cycleMode(): Promise<void> {
    return this.input(cycleMode);
  }

  pressInPane(button: PaneButton): Promise<void> {
    return this.input((terminal) => pressInPane(terminal, button));
  }

  private input(work: (terminal: SessionTerminal) => Promise<void>): Promise<void> {
    const terminal: SessionTerminal = {
      read: ({ soon = false } = {}) => this.settled(soon),
      write: (keys) => {
        this.lookedAt = Date.now();
        this.session.write(keys);
      },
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

  private async quiet(): Promise<void> {
    const until = Date.now() + READ_LIMIT_MS;
    // A screen nobody touched for that long is read at once: every press starts with that.
    const since = Date.now() - this.lookedAt;
    if (since < READ_PAUSE_MS) await pause(READ_PAUSE_MS - since);
    while (Date.now() - this.changedAt < QUIET_MS && Date.now() < until) await pause(20);
    this.lookedAt = Date.now();
  }

  /** Waits for what the last keys changed, or as long as any other read where nothing does. */
  private async drawn(): Promise<void> {
    const until = this.lookedAt + READ_PAUSE_MS + QUIET_MS;
    const isDrawing = () =>
      this.changedAt < this.lookedAt || Date.now() - this.changedAt < BRIEFLY_QUIET_MS;
    while (isDrawing() && Date.now() < until) await pause(10);
    this.lookedAt = Date.now();
  }

  /** The screen once it has stopped changing. */
  private async settled(soon: boolean): Promise<Frame> {
    await (soon ? this.drawn() : this.quiet());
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
    this.unreadSince = null;
    const held = this.holdFor(frame);
    if (held > 0) return this.readIn(held);
    this.heldSince = null;
    const isHalfDrawn = frame.kind === 'panel' && isLeftByEditor(frame.panel);
    if (isHalfDrawn && !this.hasRedrawn) {
      this.hasRedrawn = true;
      return this.open();
    }
    if (!isHalfDrawn) this.hasRedrawn = false;
    this.show(this.counts.addTo(this.dockOf(frame)));
    this.countTabs();
    this.emptyBox();
  }

  /**
   * Empties Claude Code's box of what it gave back, which is in Dash's own by now.
   * Text there hides the prompts to come, and that the turn can be interrupted.
   */
  private emptyBox(): void {
    const givenBack = () => (this.dock.kind === 'compose' ? this.dock.draft : '');
    if (!givenBack()) this.stuck = '';
    if (givenBack() === this.stuck) return;
    this.input(async (terminal) => {
      const frame = await terminal.read();
      if (frame.kind !== 'compose') return;
      // Shown as it is by now, since it is gone after.
      this.show(this.dockOf(frame));
      this.stuck = givenBack();
      if (this.stuck) await leaveBoxEmpty(terminal);
    }).catch((err: unknown) => caught('conversation.emptyBox', err));
  }

  /**
   * Looks at the tabs of a list that weren't yet, for how many each holds. Nothing
   * of it shows, and what the person does goes first: the rest is looked at after.
   */
  private countTabs(): void {
    const { dock, counts } = this;
    if (dock.kind !== 'panel') return;
    const { panel } = dock;
    const shown = panel.tabs.find(({ selected }) => selected)?.name;
    const first = counts.next(panel);
    if (!shown || !first) return;
    this.input(async (terminal) => {
      for (let name: string | undefined = first; name; name = counts.next(panel)) {
        await showTab(terminal, panel, name);
        await this.passed();
        const frame = await this.frame();
        if (frame?.kind === 'panel') counts.note(frame.panel);
        if (this.inputs > 1) break;
      }
      await showTab(terminal, panel, shown);
    }).catch((err: unknown) => caught('conversation.countTabs', err));
  }

  /** How long yet to wait before `frame` shows: it may be a passing state of the panel to come. */
  private holdFor(frame: Frame): number {
    if (frame.kind !== 'panel') return 0;
    const { panel } = frame;
    const now = Date.now();
    const unread = panel.fidelity === 'plain' ? this.changedAt + UNREAD_QUIET_MS - now : 0;
    const wait = isPassing(panel) ? HELD_MAX_MS : unread;
    if (wait <= 0) return 0;
    this.heldSince ??= now;
    return Math.min(wait, this.heldSince + HELD_MAX_MS - now);
  }

  private dockOf(frame: Frame): Dock {
    const { answered } = this;
    this.answered = null;
    if (frame.kind === 'compose') {
      const { busy, queued, mode, promptComing, promptBehind, pane } = frame;
      // Whoever wrote what hides a prompt: it has to go, and is not to be lost.
      if (promptBehind) this.sent.expectBack();
      const text = frame.draft || (promptBehind ? frame.ahead : '');
      const draft = `${frame.shell && text ? '!' : ''}${text}`;
      const given = this.sent.givenBack(draft);
      return {
        kind: 'compose',
        busy,
        queued,
        mode,
        promptComing,
        pane: pane?.lines ?? null,
        draft: given.text,
        pasted: given.pasted,
      };
    }
    const { panel } = frame;
    const { dock } = this;
    if (dock.kind === 'panel' && dock.rev === this.rev) {
      const follows = followsAs(dock.panel, panel);
      if (follows === 'kept') {
        const outcome = answered && outcomeOf(answered.panel, answered.keys, panel);
        return { ...dock, panel, outcome };
      }
      if (follows === 'samePrompt') return { ...dock, panel };
    }
    if (panel.fidelity === 'plain') this.onUnread(panel);
    return { kind: 'panel', rev: ++this.rev, panel, outcome: null };
  }

  private show(dock: Dock): void {
    if (this.closed || JSON.stringify(dock) === JSON.stringify(this.dock)) return;
    this.dock = dock;
    this.publish(dock);
  }
}
