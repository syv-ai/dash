import type { Chord, FrameKey } from '@shared/keyChord';
import { os } from '@renderer/lib';
import { bus, clock, ipc, spendClicks, type StoreModule, type Teardown } from '@renderer/platform';
import { chordsOf } from './bindings';
import { commands } from './commands';
import { CURSOR_SKIP, focus } from './focus';
import { focusedFrame, guardKeyboard } from './frameFocus';
import { resolveKey } from './resolve';

/**
 * The chords Dash takes from a frame in the pane that has the focus. Main decides
 * at the press and can't ask, so a command counts though it may be inert by then;
 * one the pane answers, only while it does. What may be typing is left to the page.
 */
function frameChords(): Chord[] {
  const pane = focus.pane();
  const context = { os, pane, paneOwns: false, typing: true, suspended: false };
  return commands.all().flatMap((command) => {
    if (!command.run && !commands.handler(command.id)) return [];
    return chordsOf(command.id).filter((chord) => {
      const press = {
        metaKey: chord.meta,
        ctrlKey: chord.ctrl,
        altKey: chord.alt,
        shiftKey: chord.shift,
        key: chord.physical ? '' : chord.key,
        code: chord.physical ? chord.key : '',
        ...{ repeat: false, defaultPrevented: false },
      };
      const candidate = { command, chords: [chord], handler: () => {} };
      return resolveKey(press, 'capture', context, [candidate]).take;
    });
  });
}

/** Ends the last loan, if it runs. */
let endLoan: Teardown | null = null;

/**
 * Takes the keyboard out of `frame` while a chord is held, as nothing else tells
 * that its keys are let go (Ctrl+Tab's walk ends there). An element beside the
 * frame has it meanwhile, in the same pane, and hands it back: once the keys are
 * let go, or as it is focused again, by a dialog the chord opened, say. If
 * something else has the keyboard by then, it keeps it.
 * Keys let go before this runs are told of by nobody: a walk waits for the next ones to be.
 */
function borrowFrom(frame: HTMLElement): HTMLElement {
  endLoan?.();
  const holder = document.createElement('span');
  holder.tabIndex = -1;
  holder.className = 'sr-only outline-none';
  // Never where the pane is come back to: it is gone by then.
  for (const [name, value] of Object.entries(CURSOR_SKIP)) holder.setAttribute(name, value);
  frame.after(holder);
  // Or it takes the keyboard back from what the chord opens, and reads what is typed there.
  spendClicks();
  holder.focus({ preventScroll: true });
  const giveBack = () => {
    end();
    frame.focus({ preventScroll: true });
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    window.removeEventListener('keyup', onKeyUp, true);
    // Later: letting go may itself take the frame off the screen (a task switch).
    clock.after(0, () => {
      if (document.activeElement === holder) giveBack();
      else holder.addEventListener('focus', giveBack);
    });
  };
  window.addEventListener('keyup', onKeyUp, true);
  const end = () => {
    window.removeEventListener('keyup', onKeyUp, true);
    holder.remove();
    endLoan = null;
  };
  endLoan = end;
  return holder;
}

/** A frame's key, pressed again beside the frame, so that whatever listens for keys here hears it as any other. */
function press(key: FrameKey): void {
  const frame = focusedFrame();
  const target = frame ? borrowFrom(frame) : (document.activeElement ?? document.body);
  target.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
}

/**
 * Keeps Dash's shortcuts working while the keyboard is in a frame, whose keys never come here
 * (main's `frameKeys`), and the keyboard out of a frame the person has left.
 */
export const frameKeysModule: StoreModule = {
  name: 'frameKeys',
  after: ['keyboard'],
  init({ add }) {
    // All that tells of a press in a frame: the window loses the keyboard to it.
    const onBlur = () => {
      if (focusedFrame()) ipc().send('app:setFrameChords', frameChords());
    };
    window.addEventListener('blur', onBlur);
    add(() => window.removeEventListener('blur', onBlur));
    add(guardKeyboard());
    add(bus.on('app:frameKey', press));
    add(() => endLoan?.());
  },
};
