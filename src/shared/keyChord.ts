// A key chord and its written form ('Meta+Shift+e', 'Ctrl+Alt+ArrowLeft',
// 'Meta+code:Backquote'): what the defaults, the stored bindings and the menu
// model hold. Matching an event and drawing keycaps is the renderer's lib/keys.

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
