import { describe, expect, it } from 'vitest';
import { IpcFailure } from '../ipc';
import { createResource, IDLE_SHOWN, shown, type ShownState } from '../resource';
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

  it('is busy from the first render of a new query, before its fetch begins, keeping the earlier answer', () => {
    const search = createResource<string, string>({
      name: 'search',
      key: (query) => query,
      fetch: () => new Promise(() => {}),
    });
    const first = (previous?: { id: string; data: string }) =>
      searchState(shown(search.get('needle'), 'needle', previous), true, false);
    expect(first()).toMatchObject({ data: undefined, busy: true });
    expect(first({ id: 'need', data: 'old' })).toMatchObject({
      data: 'old',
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

describe('a search main answers', () => {
  it('never shows one a newer search replaced as failed', async () => {
    const search = createResource<string, string>({
      name: 'search',
      key: (query) => query,
      fetch: () => Promise.reject(new IpcFailure('A newer search replaced it', 'SUPERSEDED')),
    });
    await search.refresh('needle').catch(() => {});
    expect(searchState(shown(search.get('needle'), 'needle'), true, false).error).toBeUndefined();
  });
});
