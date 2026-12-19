import { describe, expect, it } from 'vitest';
import { listSearchKey } from '../useListSearch';

const key = (k: string, more: Partial<Parameters<typeof listSearchKey>[0]> = {}) => ({
  key: k,
  isComposing: false,
  keyCode: 0,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});

describe('listSearchKey', () => {
  it('Escape clears a query first, then leaves for the list', () => {
    expect(listSearchKey(key('Escape'), 'tok')).toBe('clear');
    expect(listSearchKey(key('Escape'), '')).toBe('toList');
  });

  it('↓ and Enter go to the list', () => {
    expect(listSearchKey(key('ArrowDown'), 'tok')).toBe('toList');
    expect(listSearchKey(key('Enter'), 'tok')).toBe('toList');
  });

  it('leaves a key that ends an IME composition to the IME', () => {
    expect(listSearchKey(key('Escape', { isComposing: true }), 'tok')).toBeNull();
    expect(listSearchKey(key('Enter', { keyCode: 229 }), 'tok')).toBeNull();
  });

  it('leaves the caret its keys, and a chord to the dispatcher', () => {
    for (const k of ['Home', 'End', 'ArrowUp', 'ArrowLeft', 'a'])
      expect(listSearchKey(key(k), 'tok')).toBeNull();
    expect(listSearchKey(key('Enter', { metaKey: true }), 'tok')).toBeNull();
    expect(listSearchKey(key('ArrowDown', { shiftKey: true }), 'tok')).toBeNull();
  });
});
