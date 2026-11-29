/**
 * The one PR cache: everything Dash has fetched about pull requests, each as
 * a resource (latest-wins per key, a failed fetch keeps what it had). Nothing
 * here polls or subscribes: `prSync` (the review boot module) decides when
 * each is fetched again, and components read through `prHooks`.
 *
 * Every key names its project, by itself or through its task: a PR number
 * alone is never a key, since two projects of one forge both have a #12.
 *
 * | resource         | key                        | from main                |
 * | `branchPrs`      | task                       | `pr:forCheckout`         |
 * | `taskRelevant`   | task                       | `prReview:relevant`      |
 * | `projectPrList`  | project                    | `pr:listProject`         |
 * | `prDetails`      | project, number            | `pr:details` (forge only)|
 * | `prReviews`      | project, checkout, number  | `prReview:load` (fetches the PR's commits into the checkout) |
 */
import type {
  ConnectionNeeded,
  IpcResponse,
  PrDetails,
  PrRef,
  PrReview,
  RelevantPr,
  RelevantPrs,
} from '@shared/types';
import { useGit } from '@renderer/features/git';
import { createResource, ipc, isAbortError, singleFlight, unwrap } from '@renderer/platform';
import type { Resource, Unsubscribe } from '@renderer/platform';
import { selectActiveTask, selectTaskById, useProjects } from '@renderer/state/projects';
import { prTargetOf, type BranchPrs, type PrDetectionTarget } from './prDetectionTargets';
import type { CheckoutFacts } from './checkout';
import { useReviewModes } from './reviewMode';

export type { BranchPrs } from './prDetectionTargets';

/** A PR as its forge names it. Not a store key: those carry the project. */
export const prKey = (provider: PrRef['provider'], number: number): string =>
  `${provider}:${number}`;

/** A project's PR. */
export interface ProjectPr {
  projectId: string;
  number: number;
}

/** A project's PR as fetched into one checkout: the review reads its commits there. */
export interface PrTarget extends ProjectPr {
  cwd: string;
}

/** How long a task's looked-up PRs count as fresh: the poller's sweep period (`prSync`). */
export const BRANCH_PRS_FRESH_MS = 5 * 60_000;

const NO_PRS: BranchPrs = { current: [], all: [] };

/** What the person can do about a failed PR lookup: connect the project's
 *  forge (`NOT_CONFIGURED`) or connect it again (`UNAUTHORIZED`). A standing
 *  fact, so it is data, replacing what was listed; null for any other
 *  failure (or none), which stays the resource's error and keeps it. */
function connectionNeeded(reply: IpcResponse<unknown>): ConnectionNeeded | null {
  if (reply.success) return null;
  if (reply.code === 'NOT_CONFIGURED') return 'not-configured';
  if (reply.code === 'UNAUTHORIZED') return 'reconnect';
  return null;
}

async function branchPrsAt(target: PrDetectionTarget): Promise<BranchPrs> {
  const reply = await ipc().prForCheckout({
    projectId: target.projectId,
    cwd: target.cwd,
    defaultBranch: target.defaultBranch,
  });
  const unreachable = connectionNeeded(reply);
  if (unreachable) return { ...NO_PRS, unreachable };
  const all = unwrap(reply) ?? [];
  return { current: all.filter((p) => p.current), all };
}

/**
 * Where to look up a task's PRs, read from the projects store as the fetch
 * starts (never from when something subscribed); null when it has none to
 * look up (`prTargetOf`).
 */
function targetOf(taskId: string): PrDetectionTarget | null {
  const state = useProjects.getState();
  const task = selectTaskById(state, taskId);
  return prTargetOf(task && state.projects.find((p) => p.id === task.projectId), task);
}

/**
 * Per task: the PRs from its checked-out branch, the ones standing for it now
 * and all of them, newest first. Main reads the checkout's live branch, so a
 * session that switched branches is covered and the default branch has none.
 */
export const branchPrs: Resource<string, BranchPrs> = createResource({
  name: 'branchPrs',
  key: (taskId) => taskId,
  keep: 512,
  // A row shown again (a project expanded, a page reopened) asks again only
  // once its last lookup is this old: as old as the sweep lets a shown one get.
  staleMs: BRANCH_PRS_FRESH_MS,
  fetch: (taskId) => {
    const target = targetOf(taskId);
    if (!target) return Promise.resolve(NO_PRS);
    // The lookup is of the checkout's live branch: have git read which that
    // is too, so a task shown but not open names the branch its PRs are from.
    // The active task's git status reads it already (`gitStatus`).
    if (selectActiveTask(useProjects.getState())?.id !== taskId) {
      void useGit.getState().readBranch(taskId, target.cwd);
    }
    return branchPrsAt(target);
  },
});

/**
 * Hear each task's branch PRs whenever a lookup finds them changed, with what
 * it held before (undefined: the first lookup). For what compares across
 * polls (the merged and review-comment notices, outcome telemetry); it holds
 * no task and asks nothing.
 */
export const onBranchPrs = (
  listener: (taskId: string, prs: BranchPrs, before: BranchPrs | undefined) => void,
): Unsubscribe =>
  branchPrs.watch((taskId, state, before) => {
    if (state.data && state.data !== before.data) listener(taskId, state.data, before.data);
  });

const detailsId = ({ projectId, number }: ProjectPr): string => `${projectId}\0${number}`;

/** Per project PR: its details (forge only, no git), as the PR cards show. */
export const prDetails: Resource<ProjectPr, PrDetails> = createResource({
  name: 'prDetails',
  key: detailsId,
  fetch: async ({ projectId, number }) => {
    const details = unwrap(await ipc().prDetails({ projectId, number }));
    if (!details) throw new Error('unknown error');
    return details;
  },
});

/** Per project PR, the `updatedAt` a listing last gave for it. */
const listedAt = new Map<string, string | null>();

/**
 * A listing names each PR's `updatedAt`: details fetched before it moved are
 * out of date (shown ones are fetched again, the rest when next shown). A
 * forge that gives none (null) can't tell, so every listing counts as a move.
 */
function noteListed(projectId: string, prs: readonly RelevantPr[]): void {
  for (const pr of prs) {
    const key = { projectId, number: pr.number };
    const id = detailsId(key);
    const known = listedAt.has(id);
    const before = listedAt.get(id);
    listedAt.set(id, pr.updatedAt);
    if (!known) continue;
    // Unknown: stale, but a first fetch under way is as new as any.
    if (pr.updatedAt === null) {
      if (prDetails.get(key).status !== 'loading') prDetails.invalidate(key);
    }
    // Moved: also supersedes a fetch under way, which began before the move.
    else if (before !== pr.updatedAt) prDetails.invalidate(key);
  }
}

/** A project's open PRs as last listed: newest first; null on a forge Dash
 *  has no provider for; `{ unreachable }` when its connection is missing or
 *  refused (see `connectionNeeded`). */
export type ProjectPrsListed = RelevantPr[] | null | { unreachable: ConnectionNeeded };

/** Per project: its open PRs (`ProjectPrsListed`). */
export const projectPrList: Resource<string, ProjectPrsListed> = createResource({
  name: 'projectPrList',
  key: (projectId) => projectId,
  // Listed again each time a view starts showing it, the last listing staying meanwhile.
  staleMs: 0,
  fetch: async (projectId, signal) => {
    const reply = await ipc().prListProject({ projectId });
    const unreachable = connectionNeeded(reply);
    if (unreachable) return { unreachable };
    const prs = unwrap(reply) ?? null;
    if (prs && !signal.aborted) noteListed(projectId, prs);
    return prs;
  },
});

/**
 * Per task: the open PRs from and into its branch (null: none listed). The
 * same reply carries the review mode main settled for the task (a mode whose
 * PR merged, closed or left the branch ends there): `reviewMode` takes it,
 * unless the person changed the mode after this was asked.
 */
export const taskRelevant: Resource<string, RelevantPrs | null> = createResource({
  name: 'taskRelevant',
  key: (taskId) => taskId,
  fetch: async (taskId, signal) => {
    const asked = useReviewModes.getState().ask(taskId);
    const reply = unwrap(await ipc().prReviewRelevant({ taskId }));
    if (!reply) throw new Error('unknown error');
    // No listing: a failed ask keeps the last one; with no connection, or a
    // refused one, there are none to show.
    const last = reply.unreachable === 'failed' ? taskRelevant.get(taskId).data : null;
    const relevant = reply.relevant ?? last ?? null;
    if (signal.aborted) return relevant;
    useReviewModes.getState().settle(taskId, reply.mode, asked);
    const projectId = selectTaskById(useProjects.getState(), taskId)?.projectId;
    if (projectId && reply.relevant) {
      noteListed(projectId, [...reply.relevant.from, ...reply.relevant.into]);
    }
    return relevant;
  },
});

/** Per project PR and checkout: its review (threads, files, checks, base and head). */
export const prReviews: Resource<PrTarget, PrReview> = createResource({
  name: 'prReviews',
  key: ({ projectId, cwd, number }) => `${projectId}\0${cwd}\0${number}`,
  fetch: async ({ projectId, cwd, number }) => {
    const review = unwrap(await ipc().prReviewLoad({ projectId, cwd, number }));
    if (!review) throw new Error('unknown error');
    return review;
  },
});

/**
 * A project's forge connection was saved or removed: everything Dash asked
 * its forge is forgotten (its tasks' branch and relevant PRs, its PR list,
 * its PRs' details and reviews), and what shows is asked again from nothing.
 * Forgotten, not marked stale: a stale key keeps its data through a failed
 * fetch, and a "Connect Azure DevOps" kept that way would outlive a
 * connection whose first ask fails (a bad PAT, the network).
 */
export function forgeConnectionChanged(projectId: string): void {
  const ofProject = (taskId: string) =>
    selectTaskById(useProjects.getState(), taskId)?.projectId === projectId;
  branchPrs.clear(ofProject);
  taskRelevant.clear(ofProject);
  projectPrList.clear(projectId);
  prDetails.clear((pr) => pr.projectId === projectId);
  prReviews.clear((pr) => pr.projectId === projectId);
}

/** A checkout to measure against a PR's head. `headSha` is the checkout's
 *  own HEAD: a commit, checkout, pull or reset is another key. */
export interface CheckoutTarget {
  cwd: string;
  head: string;
  headSha: string | null;
}

/** The checkout measured against the PR head it names. */
export const prCheckouts: Resource<CheckoutTarget, CheckoutFacts> = createResource({
  name: 'prCheckouts',
  key: ({ cwd, head, headSha }) => `${cwd}\0${head}\0${headSha ?? ''}`,
  fetch: async ({ cwd, head }) => {
    try {
      const r = await ipc().prReviewCheckout({ cwd, head });
      return { cwd, head, at: r.success ? (r.data ?? null) : null };
    } catch {
      return { cwd, head, at: null };
    }
  },
});

export type PrLoadResult = { ok: true; review: PrReview } | { ok: false; error: string };

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A fetch's outcome as a value. A superseded one answers with what superseded it. */
async function outcome(target: PrTarget, flight: Promise<PrReview>): Promise<PrLoadResult> {
  try {
    return { ok: true, review: await flight };
  } catch (error) {
    if (isAbortError(error)) return outcome(target, prReviews.ensure(target));
    return { ok: false, error: errorText(error) };
  }
}

const reloads = singleFlight(
  (target: PrTarget) => outcome(target, prReviews.refresh(target)),
  (target) => prReviews.id(target),
);

/**
 * Fetch a PR's review again. A reload already under way is shared; with
 * `force` (the PR is known to have moved since that one began) a fresh fetch
 * supersedes it, and the callers waiting on the older one get the fresh answer.
 */
export function reloadPrReview(target: PrTarget, opts: { force?: boolean } = {}) {
  return opts.force ? outcome(target, prReviews.refresh(target)) : reloads.run(target);
}

/** A PR's review as last fetched, or null: read, never fetched. */
export const heldPrReview = (target: PrTarget): PrReview | null =>
  prReviews.get(target).data ?? null;

/** The open PRs from and into the task's branch as last listed; null until they are. */
export const heldRelevant = (taskId: string): RelevantPrs | null =>
  taskRelevant.get(taskId).data ?? null;

/** Hear of any task's relevant PRs changing, not their status. */
export const onRelevantData = (listener: () => void): (() => void) =>
  taskRelevant.watch((_taskId, state, before) => {
    if (state.data !== before.data) listener();
  });

/** Hear of any review's data changing, not its status (a reload under way, or one that failed). */
export const onPrReviewData = (listener: () => void): (() => void) =>
  prReviews.watch((_target, state, before) => {
    if (state.data !== before.data) listener();
  });

/** A PR's review, fetched only if Dash has none yet (or the last fetch failed). */
export const ensurePrReview = (target: PrTarget): Promise<PrLoadResult> =>
  outcome(target, prReviews.ensure(target));

/**
 * Change a loaded review in place (a write shown before the PR confirms it).
 * Nothing loaded: nothing happens. The edit supersedes a fetch under way, so
 * that one is made again: a reload waiting on it (a forced one, D96) then
 * answers with what the PR holds now, not the review from before it.
 */
export function editPrReview(target: PrTarget, edit: (review: PrReview) => PrReview): void {
  const review = prReviews.get(target).data;
  if (!review) return;
  const superseding = prReviews.fetching(target);
  prReviews.set(target, edit(review));
  if (superseding) void prReviews.refresh(target);
}
