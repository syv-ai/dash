import { describe, expect, it, vi } from 'vitest';
import type { Os } from '../os';

const m = vi.hoisted(() => ({ os: 'darwin' as Os }));
vi.mock('../os', () => ({
  get os() {
    return m.os;
  },
}));

const { formatBinding, getBindingKeys } = await import('../keys');

const chord = (key: string, mods: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  mod: false,
  shift: false,
  alt: false,
  key,
  ...mods,
});

describe('getBindingKeys', () => {
  it('names a key by its keycap, any other key upper-cased', () => {
    m.os = 'darwin';
    expect(getBindingKeys(chord('Escape'))).toEqual(['Esc']);
    expect(getBindingKeys(chord(' '))).toEqual(['Space']);
    expect(getBindingKeys(chord('ArrowUp'))).toEqual(['↑']);
    expect(getBindingKeys(chord('Enter'))).toEqual(['↵']);
    expect(getBindingKeys(chord('b'))).toEqual(['B']);
    expect(getBindingKeys(chord(','))).toEqual([',']);
  });

  it("puts the platform's modifiers first, in ⌘ ⌥ ⇧ order", () => {
    m.os = 'darwin';
    expect(getBindingKeys(chord('k', { mod: true, shift: true, alt: true }))).toEqual([
      '⌘',
      '⌥',
      '⇧',
      'K',
    ]);
    m.os = 'linux';
    expect(formatBinding(chord('k', { mod: true, shift: true }))).toBe('Ctrl+Shift+K');
  });
});
