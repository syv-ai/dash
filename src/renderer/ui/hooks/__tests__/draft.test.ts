import { describe, expect, it } from 'vitest';
import { followSaved, type Draft } from '../useDraft';

const same = <T>(s: T) => s;

describe('followSaved', () => {
  it('keeps an edit while the saved value is unchanged', () => {
    const state: Draft<string, string> = { draft: 'edited', from: 'a' };
    expect(followSaved(state, 'a', same)).toBe(state);
  });

  it('a new saved value replaces the draft', () => {
    expect(followSaved({ draft: 'edited', from: 'a' }, 'b', same)).toEqual({
      draft: 'b',
      from: 'b',
    });
  });

  it('applies toDraft to the saved value', () => {
    expect(followSaved({ draft: '6', from: 6 }, 0.5, String).draft).toBe('0.5');
  });

  it('an equal value in a new object keeps the draft, so a literal argument does not loop', () => {
    const state = { draft: { dirs: ['/a', '/b'] }, from: { dirs: ['/a'] } };
    expect(followSaved(state, { dirs: ['/a'] }, same)).toBe(state);
  });
});
