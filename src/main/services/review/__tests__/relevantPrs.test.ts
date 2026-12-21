import { describe, expect, it, vi } from 'vitest';
import type { RelevantPr } from '@shared/pr';
import type { PrListFilter } from '@main/services/forge';
import type { PrSnapshot, TaskPrLink } from '../taskPrsRepo';
import { groupRelevantPrs, listRelevantPrs } from '../relevantPrs';

const pr = (
  number: number,
  headRefName: string,
  baseRefName: string,
  state = 'open',
  fromFork = false,
) => ({ number, headRefName, baseRefName, state, fromFork, provider: 'github' }) as RelevantPr;
const link = (number: number, state?: PrSnapshot['state']): TaskPrLink => ({
  provider: 'github',
  number,
  snapshot: state ? { title: 't', url: 'u', state } : null,
});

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
    const list = vi.fn(async (f: { head?: string; base?: string }) =>
      f.head ? [pr(2, 'feat', 'main')] : [pr(5, 'x', 'feat')],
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

  /** A forge listing its branches' PRs, and these PRs by number (or failing so). */
  const forge = (byNumber: RelevantPr[] | Error, own: RelevantPr[] = []) =>
    vi.fn(async (f: PrListFilter) => {
      if (!f.numbers) return f.head ? own : [];
      if (byNumber instanceof Error) throw byNumber;
      return byNumber.filter((p) => f.numbers!.includes(p.number));
    });

  it("lists the task's links open now, by number, but the branch's own and merged ones", async () => {
    const list = forge(
      [pr(12, 'o', 'main'), pr(11, 'x', 'y'), pr(13, 'g', 'main', 'closed')],
      [pr(2, 'feat', 'main')],
    );
    const note = vi.fn();
    const links = [link(11), link(2), link(12), link(13), link(40, 'merged')];
    const got = await listRelevantPrs(list, 'feat', links, note);
    expect(list).toHaveBeenCalledWith({ numbers: [11, 12, 13] });
    expect(got.from.map((p) => p.number)).toEqual([2]);
    expect(got.linked?.map((p) => p.number)).toEqual([12, 11]);
    // A closed one is read too, and kept as last read.
    expect(note.mock.calls[0]![0].map((p: RelevantPr) => p.number)).toEqual([12, 11, 13]);
  });

  it('lists links on a detached HEAD, and never matches another forge’s number', async () => {
    const list = forge([pr(3, 'a', 'main'), pr(4, 'b', 'main')]);
    const got = await listRelevantPrs(list, null, [link(3), { ...link(4), provider: 'ado' }]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(got.linked?.map((p) => p.number)).toEqual([3]);
  });

  it("answers null for the links when they can't be read, the branch's own still", async () => {
    const list = forge(new Error('offline'), [pr(2, 'feat', 'main')]);
    const got = await listRelevantPrs(list, 'feat', [link(9)]);
    expect(got.from.map((p) => p.number)).toEqual([2]);
    expect(got.linked).toBeNull();
  });

  it('asks nothing by number without a link to ask about', async () => {
    const list = forge([]);
    await listRelevantPrs(list, 'feat', [link(40, 'merged')]);
    expect(list).not.toHaveBeenCalledWith(expect.objectContaining({ numbers: expect.anything() }));
  });
});
