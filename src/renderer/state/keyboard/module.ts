import { matchesChord, os, whenFramesSettle } from '@renderer/lib';
import { onSelect, type StoreModule, type Teardown } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { chordsOf } from './bindings';
import { commands } from './commands';
import { focus, type Pane } from './focus';
import { paneCommands } from './paneCommands';
import { resolveKey, type Candidate } from './resolve';
import { watchRevealKey } from './reveal';

let suspensions = 0;

/** How long a task switch waits for its frames to settle before its panes are asked for focus. */
const SWITCH_SETTLE_CAP_MS = 250;

/** The one window key listener's switch. */
export const dispatcher = {
  /** Lets every key through until the teardown (the Settings recorder listening). */
  suspend(): Teardown {
    suspensions++;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      suspensions--;
    };
  },
};

/** A window listener in the capture phase, so no widget can hide the event from it. */
function listen<K extends keyof WindowEventMap>(
  type: K,
  handler: (e: WindowEventMap[K]) => void,
): Teardown {
  window.addEventListener(type, handler, true);
  return () => window.removeEventListener(type, handler, true);
}

/** A plain text field: Monaco and xterm also take text, but their keys are their panes'. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  const field = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
  return field && !el.closest('.monaco-editor, .xterm');
}

/**
 * Whether the pane owned each key, asked in the capture phase: a widget may
 * act on the key on its way to the bubble phase (Monaco's hover hides on any
 * keydown, unprevented), and by then what it would have kept is gone.
 */
const ownedAtKey = new WeakMap<KeyboardEvent, boolean>();

function paneOwns(e: KeyboardEvent, phase: 'capture' | 'bubble', pane: Pane | null): boolean {
  const known = phase === 'bubble' ? ownedAtKey.get(e) : undefined;
  if (known !== undefined) return known;
  const owns = pane?.owns?.(e) ?? false;
  ownedAtKey.set(e, owns);
  return owns;
}

function onKey(phase: 'capture' | 'bubble') {
  return (e: KeyboardEvent) => {
    const pane = focus.pane();
    // Only the commands on this key are asked for their handler: asking reads
    // state, and the panes' geometry for a move, on every key typed.
    const candidates = commands.all().flatMap((command): Candidate[] => {
      const chords = chordsOf(command.id);
      if (!chords.some((c) => matchesChord(e, c))) return [];
      return [{ command, chords, handler: commands.handler(command.id, pane?.id ?? null) }];
    });
    const verdict = resolveKey(
      e,
      phase,
      {
        os,
        pane,
        paneOwns: paneOwns(e, phase, pane),
        typing: isTyping(e.target),
        suspended: suspensions > 0,
      },
      candidates,
    );
    if (!verdict.take) return;
    e.preventDefault();
    e.stopPropagation();
    if (!verdict.run) return;
    verdict.run();
    // A command may take away what held focus (a closed tab, a hidden
    // panel): once it has rendered, focus goes on rather than resting on <body>.
    requestAnimationFrame(focus.heal);
  };
}

/** Each task comes back in the pane it was left in; the old task's panes are still mounted until the switch has rendered. */
function resumeOnSwitch(): Teardown {
  let cancel: Teardown | null = null;
  const off = onSelect(
    useProjects,
    (s) => s.activeTaskId,
    (id) => {
      cancel?.();
      cancel = id === null ? null : whenFramesSettle(() => focus.resume(id), SWITCH_SETTLE_CAP_MS);
    },
    { immediate: true },
  );
  return () => {
    off();
    cancel?.();
  };
}

/**
 * The window's key listener, twice: in the capture phase for the chords Dash
 * takes before any widget, in the bubble phase for the keys a widget has
 * first (Escape). Chords are read at the key, so a rebinding needs no reload.
 * Beside it, what the focus tracker hears: where focus goes, whether a key or
 * a press came last, a focused element leaving the page, and each task switch;
 * and the reveal key's lone hold, which shows the shortcuts on screen.
 */
export const keyboardModule: StoreModule = {
  name: 'keyboard',
  after: ['settings', 'projects'],
  init({ add }) {
    add(commands.register(paneCommands));
    // Ahead of the dispatcher's: a command that moves focus moves it by key.
    add(listen('keydown', () => focus.input('key')));
    add(listen('pointerdown', () => focus.input('pointer')));
    const capture = onKey('capture');
    const bubble = onKey('bubble');
    window.addEventListener('keydown', capture, true);
    add(() => window.removeEventListener('keydown', capture, true));
    window.addEventListener('keydown', bubble);
    add(() => window.removeEventListener('keydown', bubble));
    add(listen('focusin', (e) => e.target instanceof Element && focus.note(e.target)));
    add(
      listen(
        'focusout',
        (e) => e.relatedTarget === null && e.target instanceof Element && focus.lost(e.target),
      ),
    );
    add(resumeOnSwitch());
    add(watchRevealKey());
    add(() => focus.cancelLanding());
  },
};
