import { os } from '@renderer/lib';
import type { StoreModule, Teardown } from '@renderer/platform';
import { chordsOf } from './bindings';
import { commands } from './commands';
import { focus } from './focus';
import { paneCommands } from './paneCommands';
import { resolveKey, type Candidate } from './resolve';

let suspensions = 0;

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

/** A plain text field: Monaco and xterm also take text, but their keys are their panes'. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  const field = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
  return field && !el.closest('.monaco-editor, .xterm');
}

function onKey(phase: 'capture' | 'bubble') {
  return (e: KeyboardEvent) => {
    const pane = focus.pane();
    const candidates = commands.all().map(
      (command): Candidate => ({
        command,
        chords: chordsOf(command.id),
        handler: commands.handler(command.id, pane?.id ?? null),
      }),
    );
    const verdict = resolveKey(
      e,
      phase,
      {
        os,
        pane,
        paneOwns: pane?.owns?.(e) ?? false,
        typing: isTyping(e.target),
        suspended: suspensions > 0,
      },
      candidates,
    );
    if (!verdict.take) return;
    e.preventDefault();
    e.stopPropagation();
    verdict.run?.();
  };
}

/**
 * The window's key listener, twice: in the capture phase for the chords Dash
 * takes before any widget, in the bubble phase for the keys a widget has
 * first (Escape). Chords are read at the key, so a rebinding needs no reload.
 */
export const keyboardModule: StoreModule = {
  name: 'keyboard',
  after: ['settings'],
  init({ add }) {
    add(commands.register(paneCommands));
    const capture = onKey('capture');
    const bubble = onKey('bubble');
    window.addEventListener('keydown', capture, true);
    add(() => window.removeEventListener('keydown', capture, true));
    window.addEventListener('keydown', bubble);
    add(() => window.removeEventListener('keydown', bubble));
  },
};
