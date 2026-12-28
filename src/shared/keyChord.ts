// A key chord and its written form ('Meta+Shift+e', 'Ctrl+Alt+ArrowLeft',
// 'Meta+code:Backquote'): what the defaults, the stored bindings and the menu
// model hold. Drawing keycaps is the renderer's lib/keys.

export interface Chord {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** A KeyboardEvent.key (letters lower-case), or with `physical` a KeyboardEvent.code. */
  key: string;
  physical?: boolean;
}

const MODIFIERS = [
  ['Meta', 'meta'],
  ['Ctrl', 'ctrl'],
  ['Alt', 'alt'],
  ['Shift', 'shift'],
] as const;

// The key is whatever follows the last modifier, so 'Ctrl++' is Ctrl and '+'.
const SPEC = /^((?:(?:Meta|Ctrl|Alt|Shift)\+)*)(.+)$/;
const NAMED_KEY = /^[A-Z][A-Za-z0-9]+$/;
const CODE = /^code:([A-Za-z0-9]+)$/;

/** The chord a spec writes; throws on one that is not a chord. */
export function chord(spec: string): Chord {
  const [, mods = '', key = ''] = SPEC.exec(spec) ?? [];
  const held = mods.split('+').filter(Boolean);
  if (new Set(held).size !== held.length)
    throw new SyntaxError(`Repeated modifier in chord: ${spec}`);
  const c: Chord = {
    meta: held.includes('Meta'),
    ctrl: held.includes('Ctrl'),
    alt: held.includes('Alt'),
    shift: held.includes('Shift'),
    key: '',
  };
  const code = CODE.exec(key)?.[1];
  if (code) return { ...c, key: code, physical: true };
  if (key.length === 1) return { ...c, key: key.toLowerCase() };
  if (NAMED_KEY.test(key)) return { ...c, key };
  throw new SyntaxError(`Not a key chord: ${spec}`);
}

/** The chord's written form, modifiers in Meta, Ctrl, Alt, Shift order. */
export function chordSpec(c: Chord): string {
  const mods = MODIFIERS.filter(([, field]) => c[field]).map(([name]) => `${name}+`);
  return `${mods.join('')}${c.physical ? `code:${c.key}` : c.key}`;
}

/** What matching a chord reads of a key event, the page's or main's. */
export interface KeyLike {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  key: string;
  code: string;
}

/** A chord of Dash's pressed in a frame, which main hands to the window around it (`app:frameKey`). */
export interface FrameKey extends KeyLike {
  repeat: boolean;
}

/** Whether the event is the chord: its modifiers exactly, and its key, or with `physical` its code. */
export function matchesChord(e: KeyLike, chord: Chord, platform: string): boolean {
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
  // On macOS ⌥ turns a letter into another character (⌥B types "∫"). Not
  // elsewhere: Windows reports AltGr as Ctrl+Alt, so AltGr+B typing "{" would
  // match Ctrl+Alt+B by its code and never be typed.
  return (
    platform === 'darwin' &&
    chord.alt &&
    /^[a-z]$/.test(chord.key) &&
    e.code === `Key${chord.key.toUpperCase()}`
  );
}
