import type { PrProvider, PrRef, RelevantPrs, TaskPrs } from '@shared/types';
import { DatabaseService } from '@main/db';
import { TelemetryService } from '@main/services/telemetry';
import { ConnectionConfigService } from '@main/services/forge';
import { GitService, hasGit } from '@main/services/git';
import { taskReviewModesRepo } from './taskReviewModesRepo';
import {
  prContextForProjectWith,
  prContextWith,
  prProviderFor,
  type PrContextDeps,
} from './resolve';
import { listRelevantPrs } from './relevantPrs';
import { defaultReviewPr, settleReviewMode, type ReviewModeDeps } from './reviewMode';

const appPrContextDeps: PrContextDeps = {
  getProject: (id) => DatabaseService.getProjects().find((p) => p.id === id),
  getAdoAccess: (projectId, remote) => ConnectionConfigService.getAdoAccess(projectId, remote),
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

/** The open PRs from and into the branch task `taskId`'s checkout is on now
 *  (see `listRelevantPrs`); none, with no forge asked, for a plain folder. */
async function appRelevantPrs(taskId: string): Promise<RelevantPrs> {
  const task = DatabaseService.getTask(taskId);
  if (!task) throw new Error('Unknown task');
  const branch = hasGit(task.path)
    ? ((await GitService.getBranch(task.path)) ?? task.branch)
    : null;
  const { adapter, ctx } = prContextFor(task.projectId, task.path);
  return listRelevantPrs((filter) => adapter.list(ctx, filter), branch);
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
  TelemetryService.capture(
    pr ? 'review_mode_entered' : 'review_mode_exited',
    pr ? { provider: pr.provider } : {},
  );
}

/** dashctl's PR without `--number` (see `defaultReviewPr`). */
export function appDefaultReviewPr(taskId: string): Promise<PrRef | null> {
  return defaultReviewPr(taskId, reviewModeDeps);
}
