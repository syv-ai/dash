import { describe, expect, it } from 'vitest';
import { IDLE_SHOWN, type ShownState } from '../resource';
import { searchState } from '../react';

const read = (over: Partial<ShownState<string>>): ShownState<string> => ({
  ...IDLE_SHOWN,
  status: 'ready',
  ...over,
});

describe('searchState', () => {
  it('shows the typed query’s own answer as it is', () => {
    expect(searchState(read({ data: 'mine' }), true, false)).toEqual({
      data: 'mine',
      placeholder: false,
      busy: false,
    });
  });

  it('flags an earlier query’s answer, kept while the next loads, as a placeholder', () => {
    expect(searchState(read({ data: 'old', placeholder: true }), true, false)).toEqual({
      data: 'old',
      placeholder: true,
      busy: true,
    });
  });

  it('flags an answer as a placeholder while the typed text has yet to settle', () => {
    expect(searchState(read({ data: 'settled' }), true, true)).toMatchObject({
      placeholder: true,
      busy: true,
    });
  });

  it('shows nothing while no search is asked', () => {
    expect(searchState(read({ data: 'x' }), false, true)).toEqual({
      data: undefined,
      placeholder: false,
      busy: true,
    });
  });

  it('says why the typed query’s search failed, not that nothing matched', () => {
    const failed = read({ status: 'error', error: new Error('offline') });
    expect(searchState(failed, true, false)).toMatchObject({
      data: undefined,
      busy: false,
      error: new Error('offline'),
    });
    // The next query is still settling: that one may yet answer.
    expect(searchState(failed, true, true).error).toBeUndefined();
  });
});
