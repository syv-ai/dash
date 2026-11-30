import { describe, expect, it } from 'vitest';
import type { RelevantPr } from '@shared/types';
import type { ResourceState } from '@renderer/platform';
import { failure, projectPrListing } from '../prHooks';
import type { ProjectPrsListed } from '../prStore';

// What the PR readers make of the cache's state; the fetching, refetching and
// keying are prStore's (prStore.test.ts).

const at = <T>(over: Partial<ResourceState<T>>): ResourceState<T> => ({
  data: undefined,
  error: undefined,
  status: 'ready',
  stale: false,
  ...over,
});
const listed = (over: Partial<ResourceState<ProjectPrsListed>>) => at<ProjectPrsListed>(over);
const pr = (number: number) => ({ number }) as RelevantPr;

describe('failure', () => {
  it('names the last failure while the state is failed, and nothing otherwise', () => {
    expect(failure(at({ status: 'error', error: new Error('offline') }))).toBe('offline');
    expect(failure(at({ status: 'error', error: 'refused' }))).toBe('refused');
    expect(failure(at({ status: 'ready', error: new Error('old') }))).toBeNull();
  });
});

describe('projectPrListing', () => {
  it('is undefined until the first answer', () => {
    expect(projectPrListing(listed({ status: 'idle' }))).toBeUndefined();
    expect(projectPrListing(listed({ status: 'loading' }))).toBeUndefined();
  });

  it('a forge with no provider lists null', () => {
    expect(projectPrListing(listed({ data: null }))).toEqual({
      prs: null,
      error: null,
      unreachable: null,
    });
  });

  it('a failed listing keeps the PRs and names the error; a first one shows none', () => {
    const failed = { status: 'error' as const, error: new Error('offline') };
    expect(projectPrListing(listed({ ...failed, data: [pr(4)] }))).toEqual({
      prs: [pr(4)],
      error: 'offline',
      unreachable: null,
    });
    expect(projectPrListing(listed(failed))).toEqual({
      prs: [],
      error: 'offline',
      unreachable: null,
    });
  });

  it('says a connection is missing or refused, with no PRs, not that the listing failed', () => {
    expect(projectPrListing(listed({ data: { unreachable: 'not-configured' } }))).toEqual({
      prs: [],
      error: null,
      unreachable: 'not-configured',
    });
  });
});
