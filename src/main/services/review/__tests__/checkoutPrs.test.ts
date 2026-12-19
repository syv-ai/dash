import { describe, it, expect, vi } from 'vitest';
import type { PullRequestInfo } from '@shared/pr';
import { prsForCheckout, type CheckoutGit } from '../checkoutPrs';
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
