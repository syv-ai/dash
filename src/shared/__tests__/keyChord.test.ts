import { describe, expect, it } from 'vitest';
import { chord, chordSpec } from '../keyChord';

describe('chord', () => {
  it('reads the modifiers in any order and the key', () => {
    expect(chord('Shift+Meta+e')).toEqual({
      meta: true,
      ctrl: false,
      alt: false,
      shift: true,
      key: 'e',
    });
  });

  it('round-trips through chordSpec in its written form', () => {
    for (const spec of ['Meta+Shift+e', 'Ctrl+Alt+ArrowLeft', 'Escape', 'Meta+,', 'Ctrl++', 'F6']) {
      expect(chordSpec(chord(spec))).toBe(spec);
    }
  });

  it('writes the modifiers in one order', () => {
    expect(chordSpec(chord('Shift+Alt+Ctrl+Meta+k'))).toBe('Meta+Ctrl+Alt+Shift+k');
  });

  it('lower-cases a letter', () => {
    expect(chord('Meta+E').key).toBe('e');
  });

  it('marks a code: key as physical', () => {
    const c = chord('Meta+code:Backquote');
    expect(c).toMatchObject({ meta: true, key: 'Backquote', physical: true });
    expect(chordSpec(c)).toBe('Meta+code:Backquote');
  });

  it('throws on what is not a chord', () => {
    for (const spec of ['Hyper+x', '', 'Meta+', 'Meta+Meta+x', 'code:', 'Meta+code:Back quote']) {
      expect(() => chord(spec), spec).toThrow();
    }
  });
});
