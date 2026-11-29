import type { PullRequestInfo, RelevantPr, RelevantPrs } from '@shared/types';

/** The branch's own PR, as far as the sidebar names it; whether it is a draft
 *  and its line counts once the relevant listing has them. */
export type BranchPr = Pick<PullRequestInfo, 'provider' | 'number' | 'title' | 'state'> &
  Partial<Pick<RelevantPr, 'draft' | 'additions' | 'deletions'>>;

/** The branch's own PR: the newest open one from it in the relevant listing (forks left
 *  out); until that lands, or the forge can't be asked, the task's PR lookup's. */
export function branchPr(
  relevant: RelevantPrs | null,
  detected: readonly PullRequestInfo[] | undefined,
): BranchPr | null {
  if (relevant) return relevant.from[0] ?? null;
  const pr = detected?.[0];
  return pr && pr.state === 'open' ? pr : null;
}
