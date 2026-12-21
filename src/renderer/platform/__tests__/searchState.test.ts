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
  /** A search whose every ask main answers with the next of `answers`. */
  function search(answers: Array<() => Promise<string>>) {
    const resource = createResource<string, string>({
      name: 'search',
      key: (query) => query,
      fetch: () => answers.shift()!(),
    });
    const ask = async (query: string) => {
      await resource.refresh(query).catch(() => {});
      return searchState(shown(resource.get(query), query), true, false);
    };
    return ask;
  }

  it('fails as a failure, and a later answer clears it', async () => {
    const ask = search([
      () => Promise.reject(new IpcFailure('git is gone', 'UNKNOWN')),
      () => Promise.resolve('hit'),
    ]);
    expect((await ask('needle')).error).toEqual(new IpcFailure('git is gone', 'UNKNOWN'));
    expect(await ask('needle')).toMatchObject({ data: 'hit', error: undefined });
  });

  it('never shows one a newer search replaced as failed', async () => {
    const ask = search([
      () => Promise.reject(new IpcFailure('A newer search replaced it', 'SUPERSEDED')),
    ]);
    expect((await ask('needle')).error).toBeUndefined();
  });
});
