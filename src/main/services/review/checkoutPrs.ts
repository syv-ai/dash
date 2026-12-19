import type { PullRequestInfo } from '@shared/pr';
import { forkPrOfBranch } from '@shared/prBranch';
import { getCurrentBranch, headHasMovedPast } from '@main/services/git';
import { relevantPrs } from '@main/services/forge';
import type { ForgeProvider, PrContext } from './types';

/** The git reads `prsForCheckout` makes; the app's by default. */
export interface CheckoutGit {
  getBranch(cwd: string): Promise<string | null>;
  headHasMovedPast(cwd: string, sha: string): Promise<boolean>;
}

const appGit: CheckoutGit = {
  getBranch: (cwd) => getCurrentBranch(cwd),
  headHasMovedPast: (cwd, sha) => headHasMovedPast(cwd, sha),
};

/** The forge to ask about a checkout, resolved only once there is a branch to ask about. */
export type CheckoutForge = () => { adapter: Pick<ForgeProvider, 'prsFrom'>; ctx: PrContext };

/**
 * The PRs from the branch checked out at `cwd`, newest first, with the
 * current ones flagged (see relevantPrs) and CI status on open ones. Reads
 * the live branch, so a session that switched branches gets the new
 * branch's PRs; none on the default branch (null when the project has none)
 * or a detached HEAD, which never
 * resolve `forge` (an Azure DevOps project without settings throws there).
 * A fork PR's task branch (`pr/<n>/<head>`, see `prTaskBranch`) has PR n,
 * which the forge lists under its head's own name; a branch only named like
 * one keeps its own PRs.
 */
export async function prsForCheckout(
  cwd: string,
  defaultBranch: string | null,
  forge: CheckoutForge,
  git: CheckoutGit = appGit,
): Promise<PullRequestInfo[]> {
  const branch = await git.getBranch(cwd);
  if (!branch || branch === defaultBranch) return [];
  const { adapter, ctx } = forge();
  const fork = forkPrOfBranch(branch);
  const forks = fork
    ? (await adapter.prsFrom(ctx, fork.headRefName)).filter((p) => p.number === fork.number)
    : [];
  const prs = forks.length > 0 ? forks : await adapter.prsFrom(ctx, branch);
  return relevantPrs(prs, (sha) => git.headHasMovedPast(cwd, sha));
}
