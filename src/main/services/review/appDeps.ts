import type { PrProvider, PrRef, PullRequestInfo, RelevantPrs, TaskPrs } from '@shared/pr';
import { databaseService } from '@main/db';
import { telemetryService } from '@main/services/telemetry';
import { connectionConfigService } from '@main/services/forge';
import { getCurrentBranch, hasGit } from '@main/services/git';
import { taskReviewModesRepo } from './taskReviewModesRepo';
import { taskPrsRepo, type TaskPrSource } from './taskPrsRepo';
import { createdPrs, opensPr, type ToolCall } from './createdPrs';
import { broadcast } from '@main/utils/broadcast';
import {
  prContextForProjectWith,
  prContextWith,
  prProviderFor,
  type PrContextDeps,
} from './resolve';
import { listRelevantPrs } from './relevantPrs';
import { defaultReviewPr, settleReviewMode, type ReviewModeDeps } from './reviewMode';

const appPrContextDeps: PrContextDeps = {
  getProject: (id) => databaseService.getProjects().find((p) => p.id === id),
  getAdoAccess: (projectId, remote) => connectionConfigService.getAdoAccess(projectId, remote),
};

/** The forge adapter and context for project `projectId`'s PRs, called from checkout `cwd`. */
export function prContextFor(projectId: string, cwd: string): ReturnType<typeof prContextWith> {
  return prContextWith(projectId, cwd, appPrContextDeps);
}

/** {@link prContextFor} at the project's own checkout. */
export function prContextForProject(projectId: string): ReturnType<typeof prContextWith> {
  return prContextForProjectWith(projectId, appPrContextDeps);
}

/** The provider project `projectId`'s PRs live on; null for an unknown project or forge. */
export function prProviderForProject(projectId: string): PrProvider | null {
  return prProviderFor(appPrContextDeps.getProject(projectId) ?? { gitRemote: null });
}

/** The open PRs from and into the branch task `taskId`'s checkout is on now,
 *  and those linked to the task (see `listRelevantPrs`); none from a branch,
 *  with no forge asked for them, in a plain folder. */
async function appRelevantPrs(taskId: string): Promise<RelevantPrs> {
  const task = databaseService.getTask(taskId);
  if (!task) throw new Error('Unknown task');
  const branch = hasGit(task.path) ? ((await getCurrentBranch(task.path)) ?? task.branch) : null;
  const { adapter, ctx } = prContextFor(task.projectId, task.path);
  const linked = taskPrsRepo().list(taskId);
  return listRelevantPrs((filter) => adapter.list(ctx, filter), branch, linked);
}

const reviewModeDeps: ReviewModeDeps = {
  storedMode: (id) => taskReviewModesRepo().get(id),
  storeMode: (id, pr) => taskReviewModesRepo().set(id, pr),
  relevantPrs: appRelevantPrs,
};

/** The task's relevant PRs and review mode, over the app's database and forge
 *  (see `settleReviewMode`). */
export function appTaskPrs(taskId: string): Promise<TaskPrs> {
  return settleReviewMode(taskId, reviewModeDeps);
}

/** Enter review mode for `pr` (null exits it). */
export function appSetReviewMode(taskId: string, pr: PrRef | null): void {
  reviewModeDeps.storeMode(taskId, pr);
  telemetryService.capture(
    pr ? 'review_mode_entered' : 'review_mode_exited',
    pr ? { provider: pr.provider } : {},
  );
}

/** dashctl's PR without `--number` (see `defaultReviewPr`). */
export function appDefaultReviewPr(taskId: string): Promise<PrRef | null> {
  return defaultReviewPr(taskId, reviewModeDeps);
}

/** The PRs linked to task `taskId` (`task_prs`), newest link first. */
export function appLinkedPrs(taskId: string): PrRef[] {
  return taskPrsRepo().list(taskId);
}

/** Link `pr` to the task and tell the renderer; false when it already was. */
export function appLinkPr(taskId: string, pr: PrRef, source: TaskPrSource): boolean {
  const added = taskPrsRepo().add(taskId, pr, source);
  if (added) broadcast('pr:linkedChanged', { taskId });
  return added;
}

/** Unlink `pr` from the task and tell the renderer; false when it wasn't linked. */
export function appUnlinkPr(taskId: string, pr: PrRef): boolean {
  const removed = taskPrsRepo().remove(taskId, pr);
  if (removed) broadcast('pr:linkedChanged', { taskId });
  return removed;
}

/** PR `number` of project `projectId` as its forge tells it; null when the forge has none. */
export async function appPrNumbered(
  projectId: string,
  number: number,
): Promise<PullRequestInfo | null> {
  const { adapter, ctx } = prContextForProject(projectId);
  return (await adapter.prsNumbered(ctx, [number]))[0] ?? null;
}

/**
 * Link to task `taskId` the PRs of its project's repository that a finished
 * tool call of its session (or a subagent's) opened (`createdPrs`). On the
 * hook path, so it never throws.
 */
export function appLinkCreatedPrs(taskId: string, call: ToolCall): void {
  if (!opensPr(call)) return;
  try {
    const task = databaseService.getTask(taskId);
    const project = task && databaseService.getProjects().find((p) => p.id === task.projectId);
    for (const pr of createdPrs(call, project?.gitRemote ?? null)) appLinkPr(taskId, pr, 'session');
  } catch (err) {
    console.warn('[review] linking an opened PR failed:', err);
  }
}
