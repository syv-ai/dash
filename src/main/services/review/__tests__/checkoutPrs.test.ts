import { describe, it, expect, vi } from 'vitest';
import type { PullRequestInfo, RelevantPr } from '@shared/pr';
import type { PrListFilter } from '@main/services/forge';
import { prsForCheckout, prsForTask, type CheckoutGit } from '../checkoutPrs';
import type { PrSnapshot, TaskPrLink } from '../taskPrsRepo';
import type { ForgeProvider } from '../types';

const ctx = { cwd: '/wt', projectId: 'p1', remote: null };
const pr = (
  number: number,
  state: PullRequestInfo['state'],
  headSha?: string,
): PullRequestInfo => ({
  number,
  title: `PR ${number}`,
  url: `u${number}`,
  state,
  provider: 'github',
  headSha,
});
const git = (branch: string | null, movedPast = false): CheckoutGit => ({
  getBranch: async () => branch,
  headHasMovedPast: async () => movedPast,
});

/** The forge for the checkout, resolved only when asked. */
const forgeOf = (prsFrom: ForgeProvider['prsFrom']) => vi.fn(() => ({ adapter: { prsFrom }, ctx }));

describe('prsForCheckout', () => {
  it("asks the forge for the live branch's PRs and flags the current ones", async () => {
    const prsFrom = vi.fn(async () => [pr(3, 'merged', 'a'), pr(5, 'open')]);
    const prs = await prsForCheckout(ctx.cwd, 'main', forgeOf(prsFrom), git('feature'));
    expect(prsFrom).toHaveBeenCalledWith(ctx, 'feature');
    expect(prs.map((p) => [p.number, p.current])).toEqual([
      [5, true],
      [3, false],
    ]);
  });

  it('keeps a merged PR current until the branch moves past it', async () => {
    const prsFrom = async () => [pr(3, 'merged', 'a')];
    expect((await prsForCheckout(ctx.cwd, 'main', forgeOf(prsFrom), git('f')))[0]?.current).toBe(
      true,
    );
    expect(
      (await prsForCheckout(ctx.cwd, 'main', forgeOf(prsFrom), git('f', true)))[0]?.current,
    ).toBe(false);
  });

  it('asks nothing on the default branch or a detached HEAD, nor resolves the forge', async () => {
    const forge = forgeOf(vi.fn(async () => [pr(1, 'open')]));
    expect(await prsForCheckout(ctx.cwd, 'main', forge, git('main'))).toEqual([]);
    expect(await prsForCheckout(ctx.cwd, 'main', forge, git(null))).toEqual([]);
    // An unconfigured forge (ADO without settings) is never read for a default-branch task.
    expect(forge).not.toHaveBeenCalled();
  });

  it("finds a fork task's PR by the number in its branch, not origin's same-named branch's", async () => {
    const prsFrom = vi.fn(async (_c: unknown, b: string) =>
      b === 'fix/typo' ? [pr(9, 'open'), pr(7, 'open')] : [],
    );
    const prs = await prsForCheckout(ctx.cwd, 'main', forgeOf(prsFrom), git('pr/7/fix/typo'));
    expect(prsFrom).toHaveBeenCalledWith(ctx, 'fix/typo');
    expect(prs.map((p) => p.number)).toEqual([7]);
  });

  it("keeps a branch only named like a fork task's on its own PRs", async () => {
    const prsFrom = vi.fn(async (_c: unknown, b: string) =>
      b === 'pr/7/x' ? [pr(2, 'open')] : [],
    );
    const prs = await prsForCheckout(ctx.cwd, 'main', forgeOf(prsFrom), git('pr/7/x'));
    expect(prs.map((p) => p.number)).toEqual([2]);
  });
});

describe('prsForTask', () => {
  /** A forge's PR as a by-number listing answers it. */
  const listed = (number: number, state: RelevantPr['state'], provider = 'github') =>
    ({
      number,
      title: `PR ${number} now`,
      url: `u${number}`,
      state,
      provider,
      ci: 'passing',
      headSha: `h${number}`,
    }) as RelevantPr;
  const snap = (state: PrSnapshot['state']): PrSnapshot => ({ title: 'then', url: 'u', state });
  const link = (number: number, snapshot: PrSnapshot | null = null, provider = 'github') =>
    ({ provider, number, snapshot }) as TaskPrLink;
  /** A forge with these PRs from the branch, and these by number (or failing so),
   *  their checks only when asked for, as ADO's. */
  const taskForge = (from: PullRequestInfo[], byNumber: RelevantPr[] | Error) => {
    const list = vi.fn(async (_c: unknown, f?: PrListFilter) => {
      if (byNumber instanceof Error) throw byNumber;
      return byNumber
        .filter((p) => f?.numbers?.includes(p.number))
        .map((p) => (f?.checks ? p : { ...p, ci: null }));
    });
    const prsFrom = vi.fn(async () => from);
    return { forge: vi.fn(() => ({ adapter: { prsFrom, list }, ctx })), list };
  };
  const shown = (prs: PullRequestInfo[] | null) =>
    prs?.map((p) => [p.number, p.state, p.title, p.ci ?? null]);

  it("answers the task's links on the default branch, fresh, and keeps their snapshots", async () => {
    const { forge, list } = taskForge([], [listed(4, 'closed'), listed(12, 'open')]);
    const note = vi.fn();
    const got = await prsForTask(ctx.cwd, 'main', [link(4), link(12)], forge, note, git('main'));
    expect(list).toHaveBeenCalledWith(ctx, { numbers: [4, 12], checks: true });
    expect(got.prs).toEqual([]);
    expect(shown(got.linked)).toEqual([
      [12, 'open', 'PR 12 now', 'passing'],
      [4, 'closed', 'PR 4 now', null],
    ]);
    expect(got.linked?.[0]).toMatchObject({ headSha: 'h12' });
    expect(note.mock.calls[0]![0].map((p: RelevantPr) => p.number)).toEqual([4, 12]);
  });

  it('writes only the snapshots the forge moved', async () => {
    const { forge } = taskForge([], [listed(4, 'open'), listed(12, 'open')]);
    const note = vi.fn();
    const same: PrSnapshot = { title: 'PR 4 now', url: 'u4', state: 'open' };
    await prsForTask(
      ctx.cwd,
      'main',
      [link(4, same), link(12, snap('open'))],
      forge,
      note,
      git('main'),
    );
    expect(note.mock.calls.map(([prs]) => prs.map((p: RelevantPr) => p.number))).toEqual([[12]]);
    note.mockClear();
    await prsForTask(ctx.cwd, 'main', [link(4, same)], forge, note, git('main'));
    expect(note).not.toHaveBeenCalled();
  });

  it("answers the branch's PRs and the last-read links when a snapshot can't be written", async () => {
    const { forge } = taskForge([pr(5, 'open')], [listed(4, 'closed')]);
    const note = vi.fn(() => {
      throw new Error('SQLITE_BUSY');
    });
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [link(4, snap('open'))],
      forge,
      note,
      git('feature'),
    );
    expect(got.prs.map((p) => p.number)).toEqual([5]);
    expect(shown(got.linked)).toEqual([[4, 'open', 'then', null]]);
  });

  it('answers a merged link from its snapshot without asking the forge', async () => {
    const { forge, list } = taskForge([], [listed(4, 'merged')]);
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [link(4, snap('merged'))],
      forge,
      vi.fn(),
      git('main'),
    );
    expect(list).not.toHaveBeenCalled();
    expect(shown(got.linked)).toEqual([[4, 'merged', 'then', null]]);
  });

  it('asks the 10 newest links not merged, answering the rest from their snapshots', async () => {
    const { forge, list } = taskForge([], []);
    const merged = Array.from({ length: 10 }, (_, i) => link(100 + i, snap('merged')));
    const open = Array.from({ length: 11 }, (_, i) => link(20 - i, snap('open')));
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [...merged, ...open],
      forge,
      vi.fn(),
      git('main'),
    );
    expect(list).toHaveBeenCalledWith(ctx, {
      numbers: [20, 19, 18, 17, 16, 15, 14, 13, 12, 11],
      checks: true,
    });
    // The oldest open link, past the ten asked, still shows.
    expect(got.linked?.map((p) => p.number)).toContain(10);
    expect(got.linked).toHaveLength(21);
  });

  it('asks a link never read before those with a snapshot, so each gets one', async () => {
    const { forge, list } = taskForge([], []);
    const read = Array.from({ length: 10 }, (_, i) => link(20 - i, snap('open')));
    await prsForTask(ctx.cwd, 'main', [...read, link(3)], forge, vi.fn(), git('main'));
    expect(list).toHaveBeenCalledWith(ctx, {
      numbers: [3, 20, 19, 18, 17, 16, 15, 14, 13, 12],
      checks: true,
    });
  });

  it("answers a link the forge doesn't know from its snapshot, or leaves it out with none", async () => {
    const { forge } = taskForge([], [listed(12, 'open')]);
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [link(12), link(7, snap('open')), link(99), link(12, null, 'ado')],
      forge,
      vi.fn(),
      git('main'),
    );
    expect(shown(got.linked)).toEqual([
      [12, 'open', 'PR 12 now', 'passing'],
      [7, 'open', 'then', null],
    ]);
  });

  it("answers from the snapshots when the forge can't be asked, never failing the branch's own", async () => {
    const { forge } = taskForge([pr(5, 'open')], new Error('offline'));
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [link(7, snap('open'))],
      forge,
      vi.fn(),
      git('feature'),
    );
    expect(got.prs.map((p) => p.number)).toEqual([5]);
    expect(shown(got.linked)).toEqual([[7, 'open', 'then', null]]);
  });

  it('answers null rather than drop a link never read that the forge can’t be asked about', async () => {
    const { forge } = taskForge([], new Error('offline'));
    const got = await prsForTask(
      ctx.cwd,
      'main',
      [link(7, snap('open')), link(8)],
      forge,
      vi.fn(),
      git('main'),
    );
    expect(got.linked).toBeNull();
  });

  it("lists the branch's own first and never asks about a link among them", async () => {
    const { forge, list } = taskForge([pr(5, 'open')], [listed(8, 'open')]);
    const got = await prsForTask(ctx.cwd, 'main', [link(5), link(8)], forge, vi.fn(), git('f'));
    expect(list).toHaveBeenCalledWith(ctx, { numbers: [8], checks: true });
    expect(got.prs.map((p) => p.number)).toEqual([5]);
    expect(got.linked?.map((p) => p.number)).toEqual([8]);
  });

  it('asks nothing without links', async () => {
    const { forge, list } = taskForge([], []);
    expect(await prsForTask(ctx.cwd, 'main', [], forge, vi.fn(), git('main'))).toEqual({
      prs: [],
      linked: [],
    });
    expect(list).not.toHaveBeenCalled();
  });
});
