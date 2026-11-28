import type { Project, PullRequestInfo, Task } from '@shared/types';

/** Where to look up a task's PRs; main picks the forge from the project. */
export interface PrDetectionTarget {
  taskId: string;
  cwd: string;
  defaultBranch: string;
  projectId: string;
}

/**
 * The lookup for a task of `project`. Main reads the checkout's live branch,
 * so a session that switched branches is covered and the default branch
 * yields none; the recorded `task.branch` (fixed at creation) is not
 * consulted. Null for a task or project that is gone, and for a plain
 * folder's task: no branches, no PRs. Pure, so it is tested without IPC.
 */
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
}
