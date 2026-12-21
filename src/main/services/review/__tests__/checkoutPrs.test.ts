import { describe, it, expect, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { prsForCheckout, prsForTask, type CheckoutGit } from '../checkoutPrs';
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
  const gh = (number: number) => ({ provider: 'github' as const, number });
  /** A forge with these PRs from the branch and these by number. */
  const taskForge = (from: PullRequestInfo[], byNumber: PullRequestInfo[]) => {
    const prsNumbered = vi.fn(async (_c: unknown, ns: readonly number[]) =>
      byNumber.filter((p) => ns.includes(p.number)),
    );
    const prsFrom = vi.fn(async () => from);
    return { forge: vi.fn(() => ({ adapter: { prsFrom, prsNumbered }, ctx })), prsNumbered };
  };

  it("answers the task's links on the default branch, current while open", async () => {
    const { forge } = taskForge([], [pr(4, 'merged'), pr(12, 'open')]);
    const prs = await prsForTask(ctx.cwd, 'main', [gh(4), gh(12), gh(99)], forge, git('main'));
    expect(prs.map((p) => [p.number, p.linked, p.current])).toEqual([
      [12, true, true],
      [4, true, false],
    ]);
  });

  it('answers them on a detached HEAD too', async () => {
    const { forge } = taskForge([], [pr(12, 'open')]);
    expect(await prsForTask(ctx.cwd, 'main', [gh(12)], forge, git(null))).toMatchObject([
      { number: 12, linked: true },
    ]);
  });

  it("lists the branch's own first and never asks about a link among them", async () => {
    const { forge, prsNumbered } = taskForge([pr(5, 'open')], [pr(5, 'open'), pr(8, 'open')]);
    const prs = await prsForTask(ctx.cwd, 'main', [gh(5), gh(8)], forge, git('feature'));
    expect(prsNumbered).toHaveBeenCalledWith(ctx, [8]);
    expect(prs.map((p) => [p.number, p.linked ?? false])).toEqual([
      [5, false],
      [8, true],
    ]);
  });

  it('asks about the 10 newest links only, and nothing without links', async () => {
    const { forge, prsNumbered } = taskForge([], []);
    const links = Array.from({ length: 12 }, (_, i) => gh(20 - i));
    await prsForTask(ctx.cwd, 'main', links, forge, git('main'));
    expect(prsNumbered).toHaveBeenCalledWith(ctx, [20, 19, 18, 17, 16, 15, 14, 13, 12, 11]);
    prsNumbered.mockClear();
    expect(await prsForTask(ctx.cwd, 'main', [], forge, git('main'))).toEqual([]);
    expect(prsNumbered).not.toHaveBeenCalled();
  });

  it("drops a PR the forge answers for another provider's link", async () => {
    const { forge } = taskForge([], [pr(12, 'open')]);
    const prs = await prsForTask(
      ctx.cwd,
      'main',
      [{ provider: 'ado', number: 12 }],
      forge,
      git('main'),
    );
    expect(prs).toEqual([]);
  });
});
