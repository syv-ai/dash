// Key chords: matching a keyboard event, labels for keycaps and menus.
// Pure; the registry of the app's bindings is state/settings/keybindings.ts.

import type { Chord } from '@shared/keyChord';
import { os, type Os } from './os';

/** What matching a chord reads of a key event. */
export type KeyLike = Pick<
  KeyboardEvent,
  'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'key' | 'code'
>;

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
  PageUp: 'PgUp',
  PageDown: 'PgDn',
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

/** Whether the event is the chord: its modifiers exactly, and its key, or with `physical` its code. */
export function matchesChord(e: KeyLike, chord: Chord): boolean {
  if (
    e.metaKey !== chord.meta ||
    e.ctrlKey !== chord.ctrl ||
    e.altKey !== chord.alt ||
    e.shiftKey !== chord.shift
  ) {
    return false;
  }
  if (chord.physical) return e.code === chord.key;
  if (e.key.toLowerCase() === chord.key.toLowerCase()) return true;
  // On macOS ⌥ turns a letter into another character (⌥B types "∫").
  return chord.alt && /^[a-z]$/.test(chord.key) && e.code === `Key${chord.key.toUpperCase()}`;
}

const MODIFIER_LABELS: Readonly<
  Record<Os, Readonly<Record<'ctrl' | 'meta' | 'alt' | 'shift', string>>>
> = {
  darwin: { ctrl: '\u2303', meta: '\u2318', alt: '\u2325', shift: '\u21E7' },
  win32: { ctrl: 'Ctrl', meta: 'Win', alt: 'Alt', shift: 'Shift' },
  linux: { ctrl: 'Ctrl', meta: 'Super', alt: 'Alt', shift: 'Shift' },
};

/** The character a physical key types on a US layout, which its keycap shows. */
const CODE_CHARS: Readonly<Record<string, string>> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Space: ' ',
};

function usKey(code: string): string {
  return CODE_CHARS[code] ?? /^(?:Digit|Key)(.)$/.exec(code)?.[1] ?? code;
}

/** The chord's keycaps on `on`. The modifiers are the chord's own: a ⌘ chord stays ⌘ off macOS. */
export function chordKeys(chord: Chord, on: Os = os): string[] {
  const labels = MODIFIER_LABELS[on];
  const keys = (['ctrl', 'meta', 'alt', 'shift'] as const)
    .filter((m) => chord[m])
    .map((m) => labels[m]);
  const key = chord.physical ? usKey(chord.key) : chord.key;
  keys.push(KEY_LABELS[key] ?? key.toUpperCase());
  return keys;
}

/** The chord as one string: its keycaps run together on macOS, joined by + elsewhere. */
export function chordText(chord: Chord, on: Os = os): string {
  return chordKeys(chord, on).join(on === 'darwin' ? '' : '+');
}

/**
 * The chord a key event presses, as the Settings recorder keeps it; null for a
 * modifier alone. Punctuation and digits are recorded by their physical key,
 * so the chord matches on any layout.
 */
export function chordFromEvent(e: KeyLike): Chord | null {
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) return null;
  const mods = { meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey };
  if (/^[a-z]$/i.test(e.key)) return { ...mods, key: e.key.toLowerCase() };
  // ⌥ changed the letter's character: record the letter, as matchesChord matches it.
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
  if (letter) return { ...mods, key: letter.toLowerCase() };
  if (e.key.length === 1 && e.code) return { ...mods, key: e.code, physical: true };
  return { ...mods, key: e.key };
}

/**
 * ⌘↵ on macOS, Ctrl+↵ elsewhere: submits a form or a composer from any of its
 * fields. Only the platform's own modifier: Ctrl+↵ on a Mac is the field's.
 */
export function isSubmitChord(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>): boolean {
  return e.key === 'Enter' && (os === 'darwin' ? e.metaKey : e.ctrlKey);
}

/** The submit chord, for its hint (`chordKeys`, `chordText`); `shift` for its ⇧ variant. */
export function submitChord(shift = false): Chord {
  const mac = os === 'darwin';
  return { meta: mac, ctrl: !mac, alt: false, shift, key: 'Enter' };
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
