import type { ConnectionNeeded, PullRequestInfo } from '@shared/pr';
import type { Project, Task } from '@shared/types';

/** Where to look up a task's PRs; main picks the forge from the project. */
export interface PrDetectionTarget {
  taskId: string;
  cwd: string;
  defaultBranch: string;
  projectId: string;
}

/** The lookup for a task of `project`; main reads the checkout's live branch, not the
 *  recorded `task.branch`, so a session that switched branches is covered and the default
 *  branch yields none. Null for a task or project that is gone, or a plain folder's. */
export function prTargetOf(
  project: Project | undefined,
  task: Task | undefined,
): PrDetectionTarget | null {
  if (!task || !project?.isGitRepo) return null;
  return {
    taskId: task.id,
    cwd: task.path || project.path,
    defaultBranch: project.baseRef || project.gitBranch || 'main',
    projectId: project.id,
  };
}

/** A branch's PRs: the ones standing for it now, and all of them, newest first. */
export interface BranchPrs {
  current: PullRequestInfo[];
  all: PullRequestInfo[];
  /** Set, with no PRs, when the project's forge can't be asked for a reason
   *  the person can fix (`ConnectionNeeded`): a standing fact, not a failed
   *  lookup (a failure is the resource's error, which keeps the PRs last found). */
  unreachable?: ConnectionNeeded;
}
