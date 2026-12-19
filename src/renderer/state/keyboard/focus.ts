import { clock, type Teardown } from '@renderer/platform';
import { cycleStep } from '@renderer/lib';
import { useProjects } from '@renderer/state/projects';
import { paneInDirection, walkOrder, type Direction, type PaneBox } from './paneNav';
import type { PaneId, PaneKind } from './paneKinds';

export type { PaneId, PaneKind } from './paneKinds';

/**
 * A task's panes are where it was left, so it comes back to them; an app
 * pane is the same in every task, and a press there (a task's row) lands
 * before the switch it starts.
 */
const SCOPE: Readonly<Record<PaneKind, 'task' | 'app'>> = {
  appSidebar: 'app',
  agentTerminal: 'task',
  shellDrawer: 'task',
  editor: 'task',
  sidebarList: 'task',
  details: 'task',
};

/**
 * Spread on an element that is never its pane's cursor (a view's search box):
 * focus there forgets the cursor, so coming back to the pane lands on its
 * list's tab stop, and the list answers nothing for a row while it is typed in.
 */
export const CURSOR_SKIP = { 'data-pane-cursor': 'skip' } as const;

/** Command id → what the pane does for it; absent: the pane has nothing to do for it. */
export type Handlers = Readonly<Record<string, (() => void) | undefined>>;

/** What an element inside a pane does for its cursor (a list, for the row the cursor is on). */
export type CursorHandlers = (cursor: HTMLElement) => Handlers;

export interface Pane {
  id: PaneId;
  kind: PaneKind;
  el: HTMLElement;
  /**
   * Put DOM focus on its cursor; absent, or when focus doesn't land: the
   * default. False: what it focuses isn't there yet (an editor mounting), so a
   * landing waits for it rather than taking the default.
   */
  focus?: () => boolean | void;
  /** The widget keeps this key (the terminal's own shortcuts; Escape while the editor has a hover or suggest open). */
  owns?: (e: KeyboardEvent) => boolean;
  handlers?: () => Handlers;
}

/** Where a task lands that has never been focused, and where focus heals to. */
const HOME: PaneId = 'agent';
/** The terminal the terminal chord goes to when the agent's isn't shown. */
const SHELL: PaneId = 'drawer';
const TERMINALS: ReadonlySet<PaneKind> = new Set(['agentTerminal', 'shellDrawer']);
/** A pane asked for may mount later (the editor opening, a task's views): how long it is waited for. */
const LAND_WAIT_MS = 1500;
/** How often a landing tries again while it waits. */
const LAND_RETRY_MS = 16;
/** Openers kept per task: enough to come back from a chain of opens, no more. */
const OPENERS_KEPT = 8;

/** Who opened the pane focus went into: Escape there goes back to `from`. */
interface Opener {
  from: HTMLElement;
  fromPane: PaneId;
  into: PaneId;
}

// Each id's registrations, latest last: a pane mounted twice (StrictMode, or
// a terminal shown again in a modal) is the latest one, and the earlier comes
// back when the latest unmounts.
const panes = new Map<PaneId, Pane[]>();
/** The task active when each registration came: one going under another task went with it, not closed. */
const shownFor = new WeakMap<Pane, string | null>();
/** The element last focused in each pane: its cursor when focus comes back. */
const cursors = new Map<PaneId, HTMLElement>();
/** Elements inside a pane answering for its cursor while they hold it. */
const offers = new WeakMap<Element, CursorHandlers>();
/** Each task's last focused pane. */
const lastPanes = new Map<string, PaneId>();
/** Each task's last focused pane outside its terminals: where the terminal chord goes back to. */
const lastWork = new Map<string, PaneId>();
const openers = new Map<string, Opener[]>();
/** The pane that took focus last, so its going can hand focus on. */
let holder: Pane | null = null;
/** The last input was a key: focus that follows it shows its pane's line. */
let byKey = false;
/** The pane showing its line (`data-pane-focus`). */
let marked: HTMLElement | null = null;
let landing: { id: PaneId; cancel: Teardown } | null = null;
/** The task whose coming switch leaves focus where it is. */
let kept: string | null = null;

const activeTask = (): string | null => useProjects.getState().activeTaskId;

const isFocusable = (el: Element | null): el is HTMLElement =>
  !!el && typeof (el as HTMLElement).focus === 'function';

/** The registered pane `el` is in, if any. */
function paneAt(el: Element | null | undefined): Pane | null {
  const host = el?.closest<HTMLElement>('[data-pane]');
  const id = host?.dataset.pane;
  const pane = id === undefined ? undefined : focus.get(id);
  return pane && pane.el === host ? pane : null;
}

const holds = (pane: Pane): boolean => pane.el.contains(document.activeElement);

/** The element last focused in the pane, while it is still there. */
function cursorOf(pane: Pane): HTMLElement | null {
  const last = cursors.get(pane.id);
  return last?.isConnected && pane.el.contains(last) ? last : null;
}

/**
 * Its own focus, else the element last focused there, else its tab stop (a
 * roving list's is its cursor). `waiting`: a pane whose own focus has nothing
 * to focus yet is left alone, so the landing tries again once it has.
 */
function focusCursor(pane: Pane, waiting: boolean): void {
  if (pane.focus?.() === false && waiting) return;
  if (holds(pane)) return;
  const last = cursors.get(pane.id);
  if (last?.isConnected && pane.el.contains(last)) {
    last.focus();
    if (holds(pane)) return;
  }
  const stop = pane.el.querySelector('[tabindex="0"]');
  if (isFocusable(stop)) stop.focus();
}

/** Openers into `into` in `task`: what opened it no longer leads there. */
function forget(task: string | null, into: PaneId): void {
  const stack = task === null ? undefined : openers.get(task);
  if (stack)
    openers.set(
      task!,
      stack.filter((o) => o.into !== into),
    );
}

/**
 * Focus sits in a dialog: its focus trap owns where focus goes. Not one in its
 * exit (`data-state="closed"`): its trap is released, and a pick made in it
 * lands from there when nothing had the focus to give back as it opened.
 */
function inDialog(): boolean {
  const dialog = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]');
  return !!dialog && dialog.getAttribute('data-state') !== 'closed';
}

/**
 * Focus `id` now, or as soon as it can take it, within `LAND_WAIT_MS`, else
 * `orElse`; a newer landing replaces it. A dialog holding focus ends it: one
 * opened without a key or press here (the app menu's Settings) would
 * otherwise have its focus pulled to the pane behind it, and its trap pull
 * it back, every retry.
 */
function land(id: PaneId, orElse?: PaneId): void {
  landing?.cancel();
  landing = null;
  if (inDialog() || reach(id, true)) return;
  const until = clock.now() + LAND_WAIT_MS;
  const retry = () => {
    landing = null;
    if (inDialog()) {
      forget(activeTask(), id);
      return;
    }
    if (reach(id, true)) return;
    if (clock.now() >= until) {
      if (!focus.to(id) && orElse !== undefined) focus.to(orElse);
      return;
    }
    landing = { id, cancel: clock.after(LAND_RETRY_MS, retry) };
  };
  landing = { id, cancel: clock.after(LAND_RETRY_MS, retry) };
}

/** DOM focus on the pane's cursor (where it already is, if inside); false if it can't take it now. */
function reach(id: PaneId, waiting: boolean): boolean {
  const pane = focus.get(id);
  if (!pane) return false;
  if (!holds(pane)) focusCursor(pane, waiting);
  return holds(pane);
}

/** The newest opener in the active task leads from `from` into `into`: focus is going where it was sent. */
function opening(from: PaneId, into: PaneId | undefined): boolean {
  const task = activeTask();
  const newest = task === null ? undefined : openers.get(task)?.at(-1);
  return newest?.fromPane === from && newest.into === into;
}

/** The newest opener of the pane focus is in, in the active task. */
function openerHere(): { stack: Opener[]; at: number } | null {
  const here = focus.pane();
  const task = activeTask();
  const stack = task === null ? undefined : openers.get(task);
  if (!here || !stack) return null;
  for (let at = stack.length - 1; at >= 0; at--)
    if (stack[at]!.into === here.id) return { stack, at };
  return null;
}

/** The registered panes with a box on the page: one hidden (`display: none`, a folded column) has none. */
function shownBoxes(): PaneBox[] {
  return [...panes.keys()].flatMap((id) => {
    const pane = focus.get(id)!;
    const { left, top, right, bottom, width, height } = pane.el.getBoundingClientRect();
    return width > 0 && height > 0
      ? [{ id, kind: pane.kind, rect: { left, top, right, bottom } }]
      : [];
  });
}

/**
 * Focus the first of `order`, stepping from `from`, that takes it; a pane
 * shown with nothing to focus yet (a collapsed drawer's bar) is passed over.
 */
function firstTaking(order: readonly PaneId[], from: PaneId | null, step: 1 | -1): boolean {
  let at = from;
  for (let tries = 0; tries < order.length; tries++) {
    const next = cycleStep(order, at, step)!;
    if (next === from) return false;
    if (focus.to(next)) return true;
    at = next;
  }
  return false;
}

function mark(el: HTMLElement | null): void {
  if (marked && marked !== el) marked.removeAttribute('data-pane-focus');
  marked = el;
  el?.setAttribute('data-pane-focus', 'keyboard');
}

/** The panes on screen, which one holds DOM focus, and where focus goes next. */
export const focus = {
  /** A second registration of an id replaces the first until its teardown. */
  register(pane: Pane): Teardown {
    panes.set(pane.id, [...(panes.get(pane.id) ?? []), pane]);
    shownFor.set(pane, activeTask());
    return () => {
      const left = (panes.get(pane.id) ?? []).filter((p) => p !== pane);
      if (left.length > 0) panes.set(pane.id, left);
      else panes.delete(pane.id);
      // A pane that came back in the same commit (StrictMode runs each ref
      // twice, a remount) was never closed: only one gone once the page has
      // settled, with its task still on screen, takes its openers.
      const task = shownFor.get(pane) ?? null;
      clock.after(0, () => {
        if (!panes.has(pane.id) && task === activeTask()) forget(task, pane.id);
      });
      // Its element leaves with focus in it: once the page has settled,
      // focus goes on rather than resting on <body>.
      if (holder === pane) {
        holder = null;
        clock.after(0, focus.heal);
      }
    };
  },

  /** The pane holding DOM focus, read from the page at the call so it is never stale. */
  pane(): Pane | null {
    return paneAt(document.activeElement);
  },

  get(id: PaneId): Pane | undefined {
    return panes.get(id)?.at(-1);
  },

  /** `el`, inside a pane, answers for the pane's cursor while it holds it, until the teardown. */
  offer(el: HTMLElement, handlers: CursorHandlers): Teardown {
    offers.set(el, handlers);
    return () => {
      if (offers.get(el) === handlers) offers.delete(el);
    };
  },

  /** What `pane` does for command `id` now: what holds its cursor offers (innermost first), else its own. */
  handlerIn(pane: Pane, id: string): (() => void) | undefined {
    const cursor = cursorOf(pane);
    for (let at: HTMLElement | null = cursor; at; at = at.parentElement) {
      const offered = offers.get(at)?.(cursor!)[id];
      if (offered) return offered;
      if (at === pane.el) break;
    }
    return pane.handlers?.()[id];
  },

  /** DOM focus on the pane's cursor (where it already is, if inside); false if it can't take it now. */
  to(id: PaneId): boolean {
    return reach(id, false);
  },

  /** Into `id`, remembering where focus was so Escape there comes back; waits for `id` to mount. */
  enter(id: PaneId): void {
    const from = document.activeElement;
    const here = focus.pane();
    const task = activeTask();
    if (task !== null && here && isFocusable(from)) {
      const stack = [...(openers.get(task) ?? []), { from, fromPane: here.id, into: id }];
      openers.set(task, stack.slice(-OPENERS_KEPT));
    }
    land(id);
  },

  /** DOM focus on `id` now, or as soon as it can take it (mounting, easing in), with no way back recorded. */
  land(id: PaneId): void {
    land(id);
  },

  /** Focus is in a pane something opened: `back` has somewhere to go. */
  canGoBack(): boolean {
    return openerHere() !== null;
  },

  /** To what opened the pane focus is in: its element, or its pane's cursor if that is gone. False with none. */
  back(): boolean {
    const found = openerHere();
    if (!found) return false;
    const [opener] = found.stack.splice(found.at, 1);
    if (opener!.from.isConnected) {
      opener!.from.focus();
      if (document.activeElement === opener!.from) return true;
    }
    return focus.to(opener!.fromPane);
  },

  /**
   * Whether a move towards `dir` is the move's to take: a shown pane that
   * way, or focus in a terminal, where xterm would send the chord to the
   * shell as an escape sequence it echoes.
   */
  canMove(dir: Direction): boolean {
    const here = focus.pane();
    if (!here || inDialog()) return false;
    return TERMINALS.has(here.kind) || paneInDirection(shownBoxes(), here.id, dir) !== null;
  },

  /** To the shown pane towards `dir`, or past it to the next that way if it can't take focus. False with none. */
  move(dir: Direction): boolean {
    const here = focus.pane();
    if (!here || inDialog()) return false;
    let boxes = shownBoxes();
    for (let to = paneInDirection(boxes, here.id, dir); to !== null; ) {
      if (focus.to(to)) return true;
      const tried = to;
      boxes = boxes.filter((b) => b.id !== tried);
      to = paneInDirection(boxes, here.id, dir);
    }
    return false;
  },

  /** Whether the walk can go anywhere: a shown pane to walk to, and focus not in a dialog. */
  canWalk(): boolean {
    return !inDialog() && walkOrder(shownBoxes()).some((id) => id !== focus.pane()?.id);
  },

  /** To the next (1) or previous (-1) of the task's shown panes, wrapping; from outside them, the first or last. */
  walk(step: 1 | -1): boolean {
    if (inDialog()) return false;
    return firstTaking(walkOrder(shownBoxes()), focus.pane()?.id ?? null, step);
  },

  /**
   * Into the agent terminal (the drawer's while the agent's isn't shown);
   * pressed in a terminal, back to the task's pane focused before it, else,
   * that pane gone, the first of the task's others on screen.
   */
  toggleTerminal(): void {
    const here = focus.pane();
    if (here && TERMINALS.has(here.kind)) {
      const task = activeTask();
      const before = task === null ? undefined : lastWork.get(task);
      if (before !== undefined && focus.to(before)) return;
      const others = walkOrder(shownBoxes()).filter((id) => !TERMINALS.has(focus.get(id)!.kind));
      others.some((id) => focus.to(id));
      return;
    }
    const shown = new Set(shownBoxes().map((b) => b.id));
    land(shown.has(HOME) || !shown.has(SHELL) ? HOME : SHELL);
  },

  /** A task coming on screen: its last focused pane, else the agent terminal, as each mounts. */
  resume(taskId: string): void {
    const keep = kept === taskId;
    kept = null;
    if (!keep) land(focus.lastPane(taskId) ?? HOME);
  },

  /** The next switch, if it is to `taskId`, leaves focus where it is (a task shown from the app sidebar's list). */
  keepOnSwitch(taskId: string): void {
    kept = taskId;
  },

  /**
   * Focus resting on <body> goes to the task's last pane, else the agent
   * terminal. A last pane still on screen is waited for, as a landing is: what
   * took focus away may be bringing its next view in (a PR's review loading
   * where its row was).
   */
  heal(): void {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const task = activeTask();
    const last = task === null ? null : focus.lastPane(task);
    if (last !== null && focus.get(last)) land(last, HOME);
    else focus.to(HOME);
  },

  /**
   * Focus left `target` for nowhere (the window's `focusout` with no
   * `relatedTarget`). A row unmounting under focus does that while its pane
   * stays, so no teardown heals it; it is still on the page as the event
   * fires, so whether it went is read once the page has settled. A roving
   * list (`data-roving-list`) that stays owns its rows' focus: it hands a
   * removed row's to a neighbour, and leaves a row's that only scrolled out
   * of its window on the page, where a heal would scroll the list back.
   * One still on the page but hidden (its column folded away as the editor
   * closes) lost it to the browser's own focus fixup, which no list resolves.
   */
  lost(target: Element): void {
    const list = target.closest('[data-roving-list]');
    const hidden = target.isConnected && !target.checkVisibility();
    clock.after(0, () => {
      if (hidden || (!target.isConnected && !list?.isConnected)) focus.heal();
    });
  },

  lastPane(taskId: string): PaneId | null {
    return lastPanes.get(taskId) ?? null;
  },

  /**
   * The page's last input, from the window's capture listeners. A press shows
   * no pane line. Either one is the user's, so a landing still waiting would
   * pull focus back from where they took it; a key's own command lands after
   * this. Focus the app moves meanwhile (a list re-rendering as the editor
   * opens) is no reason to give up.
   */
  input(by: 'key' | 'pointer'): void {
    byKey = by === 'key';
    focus.cancelLanding();
    if (!byKey) mark(null);
  },

  /** A pending landing stops, and the opener that sent it no longer leads anywhere. */
  cancelLanding(): void {
    if (!landing) return;
    landing.cancel();
    forget(activeTask(), landing.id);
    landing = null;
  },

  /** Focus moved to `target` (the window's `focusin`): its pane's cursor and the task's pane. */
  note(target: Element): void {
    const pane = paneAt(target);
    const left = holder;
    holder = pane;
    // Escape goes back only from the pane it was opened into, while focus has stayed there.
    if (left && left.id !== pane?.id && !opening(left.id, pane?.id)) forget(activeTask(), left.id);
    mark(pane && byKey ? pane.el : null);
    if (!pane) return;
    if (target.closest('[data-pane-cursor="skip"]')) cursors.delete(pane.id);
    else if (isFocusable(target)) cursors.set(pane.id, target);
    const task = activeTask();
    if (task === null || SCOPE[pane.kind] !== 'task') return;
    lastPanes.set(task, pane.id);
    if (!TERMINALS.has(pane.kind)) lastWork.set(task, pane.id);
  },
};
