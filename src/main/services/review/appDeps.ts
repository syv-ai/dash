import type {
  CheckoutPrs,
  PrProvider,
  PrRef,
  PullRequestInfo,
  RelevantPrs,
  TaskPrs,
} from '@shared/pr';
import { prOfCheckout } from '@shared/urls';
import { databaseService } from '@main/db';
import { telemetryService } from '@main/services/telemetry';
import { connectionConfigService, getGithubCheckoutRepoUrl } from '@main/services/forge';
import { getCurrentBranch, hasGit } from '@main/services/git';
import { taskReviewModesRepo } from './taskReviewModesRepo';
import { taskPrsRepo, type PrSnapshot } from './taskPrsRepo';
import type { ToolCall } from './createdPrs';
import { linkCreatedPrs, linkPr, unlinkPr, type CreatedPrDeps } from './prLinks';
import { prsForTask } from './checkoutPrs';
import { prInfoOf } from './linkedPrs';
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

/** The app's PR links: `task_prs`, and `pr:linkedChanged` to the renderer. */
const appLinkDeps: CreatedPrDeps = {
  repo: taskPrsRepo,
  changed: (taskId) => broadcast('pr:linkedChanged', { taskId }),
  checkout(taskId) {
    const task = databaseService.getTask(taskId);
    if (!task) return null;
    const project = appPrContextDeps.getProject(task.projectId);
    return { cwd: task.path, remote: project?.gitRemote ?? null };
  },
  ghRepoUrl: getGithubCheckoutRepoUrl,
};

/** Keep what the forge just answered for task `taskId`'s links as their snapshots. */
const noteLinked =
  (taskId: string) =>
  (prs: readonly (PrRef & PrSnapshot)[]): void =>
    taskPrsRepo().update(taskId, prs);

/** The open PRs from and into the branch task `taskId`'s checkout is on now,
 *  and those linked to the task (see `listRelevantPrs`); none from a branch,
 *  with no forge asked for them, in a plain folder. */
async function appRelevantPrs(taskId: string): Promise<RelevantPrs> {
  const task = databaseService.getTask(taskId);
  if (!task) throw new Error('Unknown task');
  const branch = hasGit(task.path) ? ((await getCurrentBranch(task.path)) ?? task.branch) : null;
  const { adapter, ctx } = prContextFor(task.projectId, task.path);
  return listRelevantPrs(
    (filter) => adapter.list(ctx, filter),
    branch,
    taskPrsRepo().list(taskId),
    noteLinked(taskId),
  );
}

/** Task `taskId`'s PRs from the branch checked out at `cwd` of project
 *  `projectId`, and those linked to the task (see `prsForTask`). */
export function appPrsForTask(
  taskId: string,
  projectId: string,
  cwd: string,
  defaultBranch: string | null,
): Promise<CheckoutPrs> {
  return prsForTask(
    cwd,
    defaultBranch,
    taskPrsRepo().list(taskId),
    () => prContextFor(projectId, cwd),
    noteLinked(taskId),
  );
}

const reviewModeDeps: ReviewModeDeps = {
  storedMode: (id) => taskReviewModesRepo().get(id),
  storeMode: (id, pr) => taskReviewModesRepo().set(id, pr),
  relevantPrs: appRelevantPrs,
  linkedPrs: appLinkedPrs,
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
  return taskPrsRepo()
    .list(taskId)
    .map(({ provider, number }) => ({ provider, number }));
}

/** Link `pr` to the task (see `linkPr`); false when it already was. */
export function appLinkPr(taskId: string, pr: PrRef, snapshot: PrSnapshot | null): boolean {
  return linkPr(taskId, pr, snapshot, appLinkDeps);
}

/** Unlink `pr` from the task (see `unlinkPr`); false when it wasn't linked. */
export function appUnlinkPr(taskId: string, pr: PrRef): boolean {
  return unlinkPr(taskId, pr, appLinkDeps);
}

/** PR `number` of project `projectId` as its forge tells it, in any state;
 *  null when the forge has none. */
export async function appPrNumbered(
  projectId: string,
  number: number,
): Promise<PullRequestInfo | null> {
  const { adapter, ctx } = prContextForProject(projectId);
  const [pr] = await adapter.list(ctx, { numbers: [number] });
  return pr ? prInfoOf(pr) : null;
}

/** The PR a web URL names when it is of task `taskId`'s checkout's
 *  repository (`prOfCheckout`); null for any other. */
export function appPrOfTaskUrl(taskId: string, url: string): Promise<PrRef | null> {
  const checkout = appLinkDeps.checkout(taskId);
  if (!checkout) return Promise.resolve(null);
  return prOfCheckout(url, checkout.remote, () => appLinkDeps.ghRepoUrl(checkout.cwd));
}

/** Link to task `taskId` the PRs a finished tool call of its session opened
 *  (see `linkCreatedPrs`). */
export function appLinkCreatedPrs(taskId: string, call: ToolCall): Promise<void> {
  return linkCreatedPrs(taskId, call, appLinkDeps);
}
