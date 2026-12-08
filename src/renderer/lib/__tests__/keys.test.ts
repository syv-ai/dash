import { describe, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import type { Os } from '../os';

const m = vi.hoisted(() => ({ os: 'darwin' as Os }));
vi.mock('../os', () => ({
  get os() {
    return m.os;
  },
}));

const {
  chordFromEvent,
  chordKeys,
  chordText,
  formatBinding,
  getBindingKeys,
  matchesChord,
  submitChord,
} = await import('../keys');

const legacy = (key: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  mod: false,
  shift: false,
  alt: false,
  key,
  ...mods,
});

describe('getBindingKeys', () => {
  it('names a key by its keycap, any other key upper-cased', () => {
    m.os = 'darwin';
    expect(getBindingKeys(legacy('Escape'))).toEqual(['Esc']);
    expect(getBindingKeys(legacy(' '))).toEqual(['Space']);
    expect(getBindingKeys(legacy('ArrowUp'))).toEqual(['↑']);
    expect(getBindingKeys(legacy('Enter'))).toEqual(['↵']);
    expect(getBindingKeys(legacy('b'))).toEqual(['B']);
    expect(getBindingKeys(legacy(','))).toEqual([',']);
  });

  it("puts the platform's modifiers first, in ⌘ ⌥ ⇧ order", () => {
    m.os = 'darwin';
    expect(getBindingKeys(legacy('k', { mod: true, shift: true, alt: true }))).toEqual([
      '⌘',
      '⌥',
      '⇧',
      'K',
    ]);
    m.os = 'linux';
    expect(formatBinding(legacy('k', { mod: true, shift: true }))).toBe('Ctrl+Shift+K');
  });
});

const event = (over: Partial<KeyboardEvent>) => ({
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  key: '',
  code: '',
  ...over,
});

describe('matchesChord', () => {
  it('matches the modifiers exactly', () => {
    const c = chord('Meta+Shift+e');
    expect(matchesChord(event({ metaKey: true, shiftKey: true, key: 'E' }), c)).toBe(true);
    expect(matchesChord(event({ metaKey: true, key: 'e' }), c)).toBe(false);
    expect(matchesChord(event({ metaKey: true, shiftKey: true, altKey: true, key: 'E' }), c)).toBe(
      false,
    );
    expect(matchesChord(event({ ctrlKey: true, shiftKey: true, key: 'E' }), c)).toBe(false);
  });

  it('matches an ⌥ letter on the physical key when ⌥ changed the character', () => {
    const c = chord('Meta+Alt+b');
    expect(matchesChord(event({ metaKey: true, altKey: true, key: '∫', code: 'KeyB' }), c)).toBe(
      true,
    );
    expect(matchesChord(event({ metaKey: true, altKey: true, key: '¬', code: 'KeyL' }), c)).toBe(
      false,
    );
  });

  it('matches a physical chord on the code, whatever character it types', () => {
    const c = chord('Meta+Shift+code:BracketLeft');
    expect(
      matchesChord(event({ metaKey: true, shiftKey: true, key: '{', code: 'BracketLeft' }), c),
    ).toBe(true);
    expect(
      matchesChord(event({ metaKey: true, shiftKey: true, key: '{', code: 'BracketRight' }), c),
    ).toBe(false);
  });
});

describe('chordKeys', () => {
  it('draws the chord with the modifiers of the OS it is on', () => {
    expect(chordKeys(chord('Meta+Alt+code:Backquote'), 'darwin')).toEqual(['⌘', '⌥', '`']);
    expect(chordKeys(chord('Ctrl+Shift+e'), 'linux')).toEqual(['Ctrl', 'Shift', 'E']);
    expect(chordKeys(chord('Ctrl+Tab'), 'darwin')).toEqual(['⌃', '⇥']);
    expect(chordKeys(chord('Ctrl+Alt+code:Digit2'), 'win32')).toEqual(['Ctrl', 'Alt', '2']);
    expect(chordKeys(chord('Ctrl+PageUp'), 'linux')).toEqual(['Ctrl', 'PgUp']);
  });

  it('joins the keycaps on macOS, with + elsewhere', () => {
    expect(chordText(chord('Meta+Shift+code:BracketRight'), 'darwin')).toBe('⌘⇧]');
    expect(chordText(chord('Ctrl+Shift+code:Period'), 'win32')).toBe('Ctrl+Shift+.');
  });
});

describe('chordFromEvent', () => {
  it('records a letter by its character, even under ⌥', () => {
    expect(
      chordFromEvent(event({ metaKey: true, key: 'K', shiftKey: true, code: 'KeyK' })),
    ).toEqual(chord('Meta+Shift+k'));
    expect(chordFromEvent(event({ metaKey: true, altKey: true, key: '∫', code: 'KeyB' }))).toEqual(
      chord('Meta+Alt+b'),
    );
  });

  it('records punctuation and digits by the physical key', () => {
    expect(
      chordFromEvent(event({ metaKey: true, shiftKey: true, key: '{', code: 'BracketLeft' })),
    ).toEqual(chord('Meta+Shift+code:BracketLeft'));
    expect(
      chordFromEvent(event({ ctrlKey: true, altKey: true, key: '2', code: 'Digit2' })),
    ).toEqual(chord('Ctrl+Alt+code:Digit2'));
  });

  it('records a named key as it is, and nothing for a modifier alone', () => {
    expect(chordFromEvent(event({ key: 'F6', code: 'F6' }))).toEqual(chord('F6'));
    expect(chordFromEvent(event({ metaKey: true, key: 'Meta', code: 'MetaLeft' }))).toBeNull();
  });
});

describe('submitChord', () => {
  it("is the platform's own modifier and ↵", () => {
    m.os = 'darwin';
    expect(submitChord()).toEqual(chord('Meta+Enter'));
    m.os = 'linux';
    expect(submitChord(true)).toEqual(chord('Ctrl+Shift+Enter'));
  });
});
