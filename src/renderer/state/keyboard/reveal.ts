import { create } from 'zustand';
import { os, type KeyLike, type Os } from '@renderer/lib';
import { clock, type Teardown } from '@renderer/platform';

/**
 * Holding the reveal key alone shows every shortcut on screen: ⌥ on macOS,
 * Ctrl elsewhere, where Alt alone opens the window's menu bar and AltGr is
 * Ctrl+Alt.
 */
const REVEAL_KEY: Readonly<Record<Os, 'Alt' | 'Control'>> = {
  darwin: 'Alt',
  win32: 'Control',
  linux: 'Control',
};

/** How long the key is held alone before the shortcuts show: longer than a
 *  chord's first key stays down alone (⌥F9, Ctrl+Tab), so a chord never flashes them. */
const REVEAL_HOLD_MS = 350;

/**
 * `held`: the reveal key went down alone, the wait running; `shown`: the
 * shortcuts show; `spent`: the key is still down but became part of
 * something else (a chord, a click), so nothing shows until it is let go.
 */
export type HoldPhase = 'idle' | 'held' | 'shown' | 'spent';

export type HoldEvent =
  | { type: 'down'; key: Pick<KeyLike, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> }
  | { type: 'up'; key: string }
  /** The wait since `held` began is over. */
  | { type: 'elapsed' }
  /** A pointer press. */
  | { type: 'press' }
  /** The window lost focus, and with it, maybe, the key's release. */
  | { type: 'blur' };

const MODIFIER_FLAG = {
  Alt: 'altKey',
  Control: 'ctrlKey',
} as const;

/** Whether `key` is the reveal key going down with no other modifier held. */
function alone(key: Extract<HoldEvent, { type: 'down' }>['key'], reveal: 'Alt' | 'Control') {
  if (key.key !== reveal) return false;
  const flags = ['metaKey', 'ctrlKey', 'altKey', 'shiftKey'] as const;
  return flags.every((flag) => key[flag] === (flag === MODIFIER_FLAG[reveal]));
}

/** The phase after `event`, on `on`. Pure: the caller runs the wait and reads `shown`. */
export function holdStep(phase: HoldPhase, event: HoldEvent, on: Os = os): HoldPhase {
  const reveal = REVEAL_KEY[on];
  switch (event.type) {
    case 'down':
      if (event.key.key === reveal && phase !== 'idle') return phase; // its auto-repeat
      if (phase === 'idle') return alone(event.key, reveal) ? 'held' : 'idle';
      return 'spent';
    case 'up':
      return event.key === reveal ? 'idle' : phase;
    case 'elapsed':
      return phase === 'held' ? 'shown' : phase;
    case 'press':
      return phase === 'idle' ? 'idle' : 'spent';
    case 'blur':
      return 'idle';
  }
}

/** Whether the shortcuts on screen show (the reveal key held alone). */
export const useShortcutReveal = create<{ shown: boolean }>(() => ({ shown: false }));

/** Feeds the window's keys, presses and blur through `holdStep`, running its wait. */
export function watchRevealKey(): Teardown {
  let phase: HoldPhase = 'idle';
  let cancelWait: Teardown | null = null;
  const feed = (event: HoldEvent) => {
    const next = holdStep(phase, event);
    if (next === phase) return;
    const from = phase;
    phase = next;
    if (from === 'held') {
      cancelWait?.();
      cancelWait = null;
    }
    if (next === 'held') cancelWait = clock.after(REVEAL_HOLD_MS, () => feed({ type: 'elapsed' }));
    useShortcutReveal.setState({ shown: next === 'shown' });
  };
  // Capture: a widget that stops a key (xterm, Monaco) must not hide it from the hold.
  const onDown = (e: KeyboardEvent) => feed({ type: 'down', key: e });
  const onUp = (e: KeyboardEvent) => feed({ type: 'up', key: e.key });
  const onPress = () => feed({ type: 'press' });
  const onBlur = () => feed({ type: 'blur' });
  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
  window.addEventListener('pointerdown', onPress, true);
  window.addEventListener('blur', onBlur);
  return () => {
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp, true);
    window.removeEventListener('pointerdown', onPress, true);
    window.removeEventListener('blur', onBlur);
    cancelWait?.();
    useShortcutReveal.setState({ shown: false });
  };
}
