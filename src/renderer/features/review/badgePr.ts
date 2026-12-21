import type { PullRequestInfo } from '@shared/pr';

/** What a task's PR badge shows, and the PRs its menu lists. */
export interface BadgePr {
  pr: PullRequestInfo;
  /** It stands for the task now; a past PR shows muted. */
  isCurrent: boolean;
  /** Every PR from the branch, newest first. */
  fromBranch: PullRequestInfo[];
  /** The PRs linked to the task, newest first. */
  linked: PullRequestInfo[];
}

/**
 * The PR a task's badge shows: the branch's current PR; with none, the
 * newest open PR linked to the task, as current; else the newest past PR,
 * the branch's before a linked one. Null with no PR at all.
 */
export function badgePr(
  current: PullRequestInfo[],
  all: PullRequestInfo[] = [],
  linked: PullRequestInfo[] = [],
): BadgePr | null {
  const fromBranch = all.length > 0 ? all : current;
  const lists = { fromBranch, linked };
  const own = current[0];
  if (own) return { pr: own, isCurrent: true, ...lists };
  const openLinked = linked.find((p) => p.state === 'open');
  if (openLinked) return { pr: openLinked, isCurrent: true, ...lists };
  const past = fromBranch[0] ?? linked[0];
  return past ? { pr: past, isCurrent: false, ...lists } : null;
}
