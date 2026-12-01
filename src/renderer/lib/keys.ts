// Key chords: matching a keyboard event, labels for keycaps and menus.
// Pure; the registry of the app's bindings is in app's keybindings.

import { os } from './os';

export interface KeyBinding {
  id: string;
  label: string;
  category: string;
  mod: boolean; // Cmd (mac) / Ctrl (win/linux)
  shift: boolean;
  alt: boolean;
  key: string; // lowercase key value
}

/** A chord without its place in the registry: what a keycap hint draws. */
export type KeyChord = Pick<KeyBinding, 'mod' | 'shift' | 'alt' | 'key'>;

export function matchesBinding(
  e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'key' | 'code'>,
  binding: KeyBinding,
): boolean {
  const modMatch = binding.mod ? e.metaKey || e.ctrlKey : !e.metaKey && !e.ctrlKey;
  const shiftMatch = binding.shift ? e.shiftKey : !e.shiftKey;
  const altMatch = binding.alt ? e.altKey : !e.altKey;
  const key = binding.key.toLowerCase();
  // On macOS ⌥ turns a letter into another character (⌥B types "∫"), so an
  // ⌥ chord also matches on the physical key.
  const keyMatch =
    e.key.toLowerCase() === key || (e.altKey && e.code === `Key${key.toUpperCase()}`);
  return modMatch && shiftMatch && altMatch && keyMatch;
}

/** The binding's key labels, one per keycap. */
export function getBindingKeys(binding: KeyChord): string[] {
  const isMac = os === 'darwin';
  const keys: string[] = [];
  if (binding.mod) keys.push(isMac ? '\u2318' : 'Ctrl');
  if (binding.alt) keys.push(isMac ? '\u2325' : 'Alt');
  if (binding.shift) keys.push(isMac ? '\u21E7' : 'Shift');

  let keyLabel = binding.key;
  if (keyLabel === 'Escape') keyLabel = 'Esc';
  else if (keyLabel === ' ') keyLabel = 'Space';
  else if (keyLabel === 'ArrowUp') keyLabel = '\u2191';
  else if (keyLabel === 'ArrowDown') keyLabel = '\u2193';
  else if (keyLabel === 'ArrowLeft') keyLabel = '\u2190';
  else if (keyLabel === 'ArrowRight') keyLabel = '\u2192';
  else if (keyLabel === 'Enter') keyLabel = '\u21B5';
  else if (keyLabel === 'Backspace') keyLabel = '\u232B';
  else if (keyLabel === 'Delete') keyLabel = '\u2326';
  else if (keyLabel === 'Tab') keyLabel = '\u21E5';
  else if (keyLabel === '`') keyLabel = '`';
  else if (keyLabel === ',') keyLabel = ',';
  else keyLabel = keyLabel.toUpperCase();

  keys.push(keyLabel);
  return keys;
}

export function formatBinding(binding: KeyChord): string {
  return getBindingKeys(binding).join(os === 'darwin' ? '' : '+');
}

/**
 * ⌘↵ on macOS, Ctrl+↵ elsewhere: submits a form or a composer from any of its
 * fields. Only the platform's own modifier: Ctrl+↵ on a Mac is the field's.
 */
export function isSubmitChord(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>): boolean {
  return e.key === 'Enter' && (os === 'darwin' ? e.metaKey : e.ctrlKey);
}

/** The submit chord, for its hint (`getBindingKeys`, `formatBinding`); `shift` for its ⇧ variant. */
export function submitChord(shift = false): KeyChord {
  return { mod: true, shift, alt: false, key: 'Enter' };
}

export function bindingFromEvent(e: KeyboardEvent): KeyChord | null {
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) return null;

  return {
    mod: e.metaKey || e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
    key: e.key.length === 1 ? e.key.toLowerCase() : e.key,
  };
}
