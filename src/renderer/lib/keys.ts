// Key chords: matching a keyboard event, labels for keycaps and menus.
// Pure; the registry of the app's bindings is in app's keybindings.

import { IS_MAC as isMac } from './mousePress';

export interface KeyBinding {
  id: string;
  label: string;
  category: string;
  mod: boolean; // Cmd (mac) / Ctrl (win/linux)
  shift: boolean;
  alt: boolean;
  key: string; // lowercase key value
}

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

/** Get individual key labels as an array for rendering as keycaps */
export function getBindingKeys(binding: KeyBinding): string[] {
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

export function formatBinding(binding: KeyBinding): string {
  return getBindingKeys(binding).join(isMac ? '' : '+');
}

export function bindingFromEvent(
  e: KeyboardEvent,
): Omit<KeyBinding, 'id' | 'label' | 'category'> | null {
  // Ignore bare modifier presses
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) return null;

  return {
    mod: e.metaKey || e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
    key: e.key.length === 1 ? e.key.toLowerCase() : e.key,
  };
}
