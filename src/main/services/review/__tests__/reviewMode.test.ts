import { describe, expect, it } from 'vitest';
import type { PrRef, RelevantPr, RelevantPrs } from '@shared/pr';
import {
  defaultReviewPr,
  reviewModeHolds,
  settleReviewMode,
  type ReviewModeDeps,
} from '../reviewMode';
import { UnsupportedForgeError } from '../resolve';
import { AdoUnauthorizedError } from '../forgeErrors';
import { AzSignedOutError } from '@main/services/forge';
import { listRelevantPrs } from '../relevantPrs';

const pr = (number: number, provider: RelevantPr['provider'] = 'github') =>
  ({ number, provider }) as RelevantPr;
const relevant = (
  from: number[],
  into: number[] = [],
  linked: number[] | null = [],
): RelevantPrs => ({
  branch: 'feat',
  from: from.map((n) => pr(n)),
  into: into.map((n) => pr(n)),
  linked: linked && linked.map((n) => pr(n)),
});

function deps(stored: PrRef | null, listing: RelevantPrs | Error, links: PrRef[] = []) {
  let mode = stored;
  const d: ReviewModeDeps = {
    storedMode: () => mode,
    storeMode: (_id, p) => void (mode = p),
    relevantPrs: async () => {
      if (listing instanceof Error) throw listing;
      return listing;
    },
    linkedPrs: () => links,
  };
  return { d, mode: () => mode };
}

const gh = (number: number): PrRef => ({ provider: 'github', number });

describe('reviewModeHolds', () => {
  it('holds for an open PR from or into the branch, on the same provider', () => {
    expect(reviewModeHolds(gh(3), relevant([3]), [])).toBe(true);
    expect(reviewModeHolds(gh(7), relevant([3], [7]), [])).toBe(true);
    expect(reviewModeHolds(gh(9), relevant([3], [7]), [])).toBe(false);
    expect(reviewModeHolds({ provider: 'ado', number: 3 }, relevant([3]), [])).toBe(false);
  });

  it('holds for an open PR linked to the task, and ends once the link is not open', () => {
    expect(reviewModeHolds(gh(12), relevant([3], [], [12]), [gh(12)])).toBe(true);
    expect(reviewModeHolds(gh(12), relevant([3], [], []), [gh(12)])).toBe(false);
  });

  it("holds for one of the task's links while its linked PRs couldn't be read", () => {
    expect(reviewModeHolds(gh(12), relevant([3], [], null), [gh(12)])).toBe(true);
    expect(reviewModeHolds(gh(9), relevant([3], [], null), [gh(12)])).toBe(false);
  });
});

describe('settleReviewMode', () => {
  it('keeps a mode that holds, with the relevant PRs', async () => {
    const { d, mode } = deps(gh(7), relevant([3], [7]));
    expect(await settleReviewMode('t', d)).toEqual({
      relevant: relevant([3], [7]),
      unreachable: null,
      mode: gh(7),
    });
    expect(mode()).toEqual(gh(7));
  });

  it('ends a mode whose PR merged, closed, or left the branch', async () => {
    const { d, mode } = deps(gh(9), relevant([3]));
    expect((await settleReviewMode('t', d)).mode).toBeNull();
    expect(mode()).toBeNull();
  });

  it('keeps the stored mode when the forge cannot be asked', async () => {
    const { d, mode } = deps(gh(9), new Error('offline'));
    expect(await settleReviewMode('t', d)).toEqual({
      relevant: null,
      unreachable: 'failed',
      mode: gh(9),
    });
    expect(mode()).toEqual(gh(9));
  });

  it('says why the forge cannot be asked: no login, a refused token, or a failure', async () => {
    const why = async (err: Error) => (await settleReviewMode('t', deps(null, err).d)).unreachable;
    expect(await why(new AzSignedOutError())).toBe('az-signed-out');
    expect(await why(new AdoUnauthorizedError('rejected'))).toBe('reconnect');
    expect(await why(new Error('getaddrinfo ENOTFOUND dev.azure.com'))).toBe('failed');
  });

  it('lists none on a forge Dash has no provider for, keeping the stored mode', async () => {
    const { d, mode } = deps(gh(9), new UnsupportedForgeError());
    expect(await settleReviewMode('t', d)).toEqual({
      relevant: { branch: null, from: [], into: [], linked: [] },
      unreachable: null,
      mode: gh(9),
    });
    expect(mode()).toEqual(gh(9));
  });
});

describe('defaultReviewPr', () => {
  it('is the review-mode PR, else the newest PR from the branch, else null', async () => {
    expect(await defaultReviewPr('t', deps(gh(7), relevant([3], [7])).d)).toEqual(gh(7));
    expect(await defaultReviewPr('t', deps(null, relevant([5, 3], [7])).d)).toEqual(gh(5));
    expect(await defaultReviewPr('t', deps(null, relevant([], [7])).d)).toBeNull();
    expect(await defaultReviewPr('t', deps(null, relevant([], [], [12])).d)).toBeNull();
  });

  it('keeps review mode on a linked PR, and while the linked PRs could not be read', async () => {
    for (const linked of [[12], null]) {
      const { d, mode } = deps(gh(12), relevant([3], [], linked), [gh(12)]);
      expect(await defaultReviewPr('t', d)).toEqual(gh(12));
      expect(mode()).toEqual(gh(12));
    }
  });

  it('falls back to the own PR once a stale mode ends', async () => {
    const { d, mode } = deps(gh(9), relevant([3]));
    expect(await defaultReviewPr('t', d)).toEqual(gh(3));
    expect(mode()).toBeNull();
  });

  it("never picks a fork's PR from a same-named branch", async () => {
    const listed = (number: number, fromFork: boolean) =>
      ({
        number,
        provider: 'github',
        state: 'open',
        headRefName: 'feat',
        baseRefName: 'main',
        fromFork,
      }) as RelevantPr;
    const d: ReviewModeDeps = {
      storedMode: () => null,
      storeMode: () => undefined,
      relevantPrs: () =>
        listRelevantPrs(async (f) => (f.head ? [listed(8, true), listed(4, false)] : []), 'feat'),
      linkedPrs: () => [],
    };
    expect(await defaultReviewPr('t', d)).toEqual(gh(4));
  });

  it("answers the stored mode offline, else the forge's error", async () => {
    expect(await defaultReviewPr('t', deps(gh(9), new Error('offline')).d)).toEqual(gh(9));
    await expect(defaultReviewPr('t', deps(null, new Error('offline')).d)).rejects.toThrow(
      'offline',
    );
  });
});
