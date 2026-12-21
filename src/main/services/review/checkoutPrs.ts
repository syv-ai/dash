import { samePr, type PrRef, type PullRequestInfo } from '@shared/pr';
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

/** How many of a task's links `prsForTask` asks about: each is a forge call
 *  on every poll. */
const LINKED_PRS_ASKED = 10;

/** {@link CheckoutForge}, able to read PRs by number too. */
export type TaskForge = () => {
  adapter: Pick<ForgeProvider, 'prsFrom' | 'prsNumbered'>;
  ctx: PrContext;
};

/**
 * The checkout's PRs (`prsForCheckout`), then the PRs linked to its task
 * (`linked`, newest link first; the first `LINKED_PRS_ASKED` of them) that
 * aren't among those, newest first, each flagged `linked` and current while
 * open. Linked PRs are asked on the default branch and a detached HEAD too,
 * where the checkout has none of its own: an agent in the project's own
 * checkout opens its PRs from branches it never checks out there.
 */
export async function prsForTask(
  cwd: string,
  defaultBranch: string | null,
  linked: readonly PrRef[],
  forge: TaskForge,
  git: CheckoutGit = appGit,
): Promise<PullRequestInfo[]> {
  const own = await prsForCheckout(cwd, defaultBranch, forge, git);
  const asked = linked.slice(0, LINKED_PRS_ASKED).filter((r) => !own.some((p) => samePr(p, r)));
  if (asked.length === 0) return own;
  const { adapter, ctx } = forge();
  const found = await adapter.prsNumbered(
    ctx,
    asked.map((r) => r.number),
  );
  const linkedPrs = found
    .filter((p) => asked.some((r) => samePr(p, r)))
    .sort((a, b) => b.number - a.number)
    .map((p) => ({ ...p, linked: true, current: p.state === 'open' }));
  return [...own, ...linkedPrs];
}
