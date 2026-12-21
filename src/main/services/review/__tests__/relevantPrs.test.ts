import { describe, expect, it, vi } from 'vitest';
import type { RelevantPr } from '@shared/pr';
import { groupRelevantPrs, listRelevantPrs } from '../relevantPrs';

const pr = (
  number: number,
  headRefName: string,
  baseRefName: string,
  state = 'open',
  fromFork = false,
) => ({ number, headRefName, baseRefName, state, fromFork, provider: 'github' }) as RelevantPr;
const ref = (number: number) => ({ provider: 'github' as const, number });

describe('groupRelevantPrs', () => {
  it('keeps open PRs whose head or base is the branch, newest first', () => {
    const got = groupRelevantPrs(
      'feat',
      [pr(3, 'feat', 'main'), pr(9, 'feat', 'main'), pr(4, 'feat', 'main', 'merged')],
      [pr(7, 'sub', 'feat'), pr(8, 'other', 'main')],
    );
    expect(got.branch).toBe('feat');
    expect(got.from.map((p) => p.number)).toEqual([9, 3]);
    expect(got.into.map((p) => p.number)).toEqual([7]);
  });

  it('drops a match on a different branch', () => {
    expect(groupRelevantPrs('feat', [pr(1, 'feature', 'main')], []).from).toEqual([]);
  });

  it("never counts a fork's same-named branch as from this one; a fork's PR into it stays", () => {
    const got = groupRelevantPrs(
      'feat',
      [pr(5, 'feat', 'main', 'open', true), pr(2, 'feat', 'main')],
      [pr(6, 'feat', 'feat', 'open', true)],
    );
    expect(got.from.map((p) => p.number)).toEqual([2]);
    expect(got.into.map((p) => p.number)).toEqual([6]);
  });
});

describe('listRelevantPrs', () => {
  it('asks the forge for both directions', async () => {
    const list = vi.fn(async (f?: { head?: string; base?: string }) =>
      f?.head ? [pr(2, 'feat', 'main')] : [pr(5, 'x', 'feat')],
    );
    const got = await listRelevantPrs(list, 'feat');
    expect(list).toHaveBeenCalledWith({ head: 'feat' });
    expect(list).toHaveBeenCalledWith({ base: 'feat' });
    expect(got.from.map((p) => p.number)).toEqual([2]);
    expect(got.into.map((p) => p.number)).toEqual([5]);
  });

  it('lists nothing on a detached HEAD, without asking', async () => {
    const list = vi.fn();
    expect(await listRelevantPrs(list, null)).toEqual({
      branch: null,
      from: [],
      into: [],
      linked: [],
    });
    expect(list).not.toHaveBeenCalled();
  });

  it("lists the task's open links from the unfiltered listing, but the branch's own", async () => {
    const open = [
      pr(12, 'other', 'main'),
      pr(2, 'feat', 'main'),
      pr(11, 'x', 'y'),
      pr(5, 'z', 'y'),
    ];
    const list = vi.fn(async (f?: { head?: string; base?: string }) =>
      !f ? [...open, pr(13, 'gone', 'main', 'merged')] : f.head ? [pr(2, 'feat', 'main')] : [],
    );
    const got = await listRelevantPrs(list, 'feat', [ref(11), ref(2), ref(12), ref(13), ref(40)]);
    expect(list).toHaveBeenCalledWith();
    expect(got.from.map((p) => p.number)).toEqual([2]);
    expect(got.linked.map((p) => p.number)).toEqual([12, 11]);
  });

  it('lists links on a detached HEAD, and never matches another forge’s number', async () => {
    const list = vi.fn(async () => [pr(3, 'a', 'main'), pr(4, 'b', 'main')]);
    const got = await listRelevantPrs(list, null, [ref(3), { provider: 'ado', number: 4 }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(got.linked.map((p) => p.number)).toEqual([3]);
  });

  it('asks for no unfiltered listing without links', async () => {
    const list = vi.fn(async () => []);
    await listRelevantPrs(list, 'feat', []);
    expect(list).not.toHaveBeenCalledWith();
  });
});
