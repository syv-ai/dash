// Key chords: matching a keyboard event, labels for keycaps and menus.
// Pure; the registry of the app's bindings is state/settings/keybindings.ts.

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

/** Keycap labels for the keys whose name isn't their label; any other key is its name, upper-cased. */
const KEY_LABELS: Readonly<Record<string, string>> = {
  Escape: 'Esc',
  ' ': 'Space',
  ArrowUp: '\u2191',
  ArrowDown: '\u2193',
  ArrowLeft: '\u2190',
  ArrowRight: '\u2192',
  Enter: '\u21B5',
  Backspace: '\u232B',
  Delete: '\u2326',
  Tab: '\u21E5',
};

/** The binding's key labels, one per keycap. */
export function getBindingKeys(binding: KeyChord): string[] {
  const isMac = os === 'darwin';
  const keys: string[] = [];
  if (binding.mod) keys.push(isMac ? '\u2318' : 'Ctrl');
  if (binding.alt) keys.push(isMac ? '\u2325' : 'Alt');
  if (binding.shift) keys.push(isMac ? '\u21E7' : 'Shift');
  keys.push(KEY_LABELS[binding.key] ?? binding.key.toUpperCase());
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
