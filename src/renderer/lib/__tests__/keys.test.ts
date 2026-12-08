import { describe, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import type { Os } from '../os';

const m = vi.hoisted(() => ({ os: 'darwin' as Os }));
vi.mock('../os', () => ({
  get os() {
    return m.os;
  },
}));

const { chordFromEvent, chordKeys, chordText, matchesChord, submitChord } = await import('../keys');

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

  it("off macOS a Ctrl+Alt letter matches only its character: AltGr+B types '{'", () => {
    const c = chord('Ctrl+Alt+b');
    expect(
      matchesChord(event({ ctrlKey: true, altKey: true, key: '{', code: 'KeyB' }), c, 'win32'),
    ).toBe(false);
    expect(
      matchesChord(event({ ctrlKey: true, altKey: true, key: 'b', code: 'KeyB' }), c, 'win32'),
    ).toBe(true);
  });

  it('matches an ⌥ letter on the physical key when ⌥ changed the character', () => {
    const c = chord('Meta+Alt+b');
    expect(
      matchesChord(event({ metaKey: true, altKey: true, key: '∫', code: 'KeyB' }), c, 'darwin'),
    ).toBe(true);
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
  it('names a key by its keycap, any other key upper-cased', () => {
    const keycap = (spec: string) => chordKeys(chord(spec), 'darwin');
    expect(keycap('Escape')).toEqual(['Esc']);
    expect(keycap('ArrowUp')).toEqual(['↑']);
    expect(keycap('Enter')).toEqual(['↵']);
    expect(keycap('b')).toEqual(['B']);
    expect(keycap(',')).toEqual([',']);
  });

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
