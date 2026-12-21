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
  PrDetails,
  PrRef,
  PrReview,
  RelevantPr,
  RelevantPrs,
} from '@shared/pr';
import type { IpcResponse } from '@shared/ipcResponse';
import type { FixPage } from '@shared/fixPages';
import { connectionNeededFor } from '@shared/forgeConnection';
import { providerForRemote } from '@shared/urls';
import { useGit } from '@renderer/features/git';
import {
  createResource,
  ipc,
  isAbortError,
  problemOf,
  request,
  singleFlight,
  unwrap,
} from '@renderer/platform';
import type { Loaded, Resource, Unsubscribe } from '@renderer/platform';
import {
  recheckAdo,
  recheckGh,
  selectActiveTask,
  selectTaskById,
  useProjects,
} from '@renderer/state/projects';
import { prTargetOf, type BranchPrs, type PrDetectionTarget } from './prDetectionTargets';
import type { CheckoutFacts } from './checkout';
import { useReviewModes } from './reviewMode';

export type { BranchPrs } from './prDetectionTargets';

/** A PR as its forge names it. Not a store key: those carry the project. */
export const prKey = (provider: PrRef['provider'], number: number): string =>
  `${provider}:${number}`;

/** A PR by its project and number: the key a PR's details are fetched under. */
export interface ProjectPrRef {
  projectId: string;
  number: number;
}

/** A project's PR as fetched into one checkout: the review reads its commits there. */
export interface PrTarget extends ProjectPrRef {
  cwd: string;
}

/** How long a task's looked-up PRs count as fresh: the poller's sweep period (`prSync`). */
export const BRANCH_PRS_FRESH_MS = 5 * 60_000;

const NO_PRS: BranchPrs = { current: [], all: [] };

/** A failed reply's `connectionNeededFor`: a standing fact the PR views offer
 *  to act on, so it is data, replacing what was listed; null for success or
 *  any other failure, which stays the resource's error and keeps it. */
const connectionNeeded = (reply: IpcResponse<unknown>): ConnectionNeeded | null =>
  reply.success ? null : connectionNeededFor(reply.code);

async function branchPrsAt(target: PrDetectionTarget): Promise<BranchPrs> {
  const reply = await ipc().invoke('pr:forCheckout', {
    projectId: target.projectId,
    cwd: target.cwd,
  });
  const unreachable = connectionNeeded(reply);
  if (unreachable) return { ...NO_PRS, unreachable };
  const all = unwrap(reply);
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

const detailsId = ({ projectId, number }: ProjectPrRef): string => `${projectId}\0${number}`;

/** Per project PR: its details (forge only, no git), as the PR cards show. */
export const prDetails: Resource<ProjectPrRef, PrDetails> = createResource({
  name: 'prDetails',
  key: detailsId,
  fetch: async ({ projectId, number }) => {
    const details = await request('pr:details', { projectId, number });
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
 *  has no provider for; `{ unreachable }` when the person has a fix to make
 *  (see `connectionNeeded`). */
export type ProjectPrsListed = RelevantPr[] | null | { unreachable: ConnectionNeeded };

/** Per project: its open PRs (`ProjectPrsListed`). */
export const projectPrList: Resource<string, ProjectPrsListed> = createResource({
  name: 'projectPrList',
  key: (projectId) => projectId,
  // Listed again each time a view starts showing it, the last listing staying meanwhile.
  staleMs: 0,
  fetch: async (projectId, signal) => {
    const reply = await ipc().invoke('pr:listProject', { projectId });
    const unreachable = connectionNeeded(reply);
    if (unreachable) return { unreachable };
    const prs = unwrap(reply);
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
    const reply = await request('prReview:relevant', { taskId });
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
    const review = await request('prReview:load', { projectId, cwd, number });
    if (!review) throw new Error('unknown error');
    return review;
  },
});

/**
 * A project's forge connection was saved or removed: what Dash asked its
 * forge is out of date.
 * The PR lists (its tasks' branch and relevant PRs, its PR list) are
 * forgotten and asked again from nothing: a stale key keeps its data through
 * a failed fetch, and an offer to connect kept that way would outlive a
 * connection whose first ask fails (a bad PAT, the network). Its PRs'
 * details and reviews hold no such offer, only marked stale: an open review
 * keeps its threads and heads while it is asked again. Other features' lists
 * of the forge hear of it too (`ForgeLists`).
 */
export function forgeConnectionChanged(projectId: string): void {
  const ofProject = (taskId: string) =>
    selectTaskById(useProjects.getState(), taskId)?.projectId === projectId;
  branchPrs.clear(ofProject);
  taskRelevant.clear(ofProject);
  projectPrList.clear(projectId);
  prDetails.invalidate((pr) => pr.projectId === projectId);
  prReviews.invalidate((pr) => pr.projectId === projectId);
  for (const lists of otherForgeLists) lists.connectionChanged(projectId);
}

/** The offer a PR list holds in place of its PRs (`connectionNeeded`), if any. */
const standingOffer = (data: unknown): ConnectionNeeded | null =>
  (data as { unreachable?: ConnectionNeeded } | null | undefined)?.unreachable ?? null;

/** A held list of the project's forge, as `askForgeAgain` handles each. */
export interface HeldList {
  refresh: () => Promise<unknown>;
  data: () => unknown;
  clear: () => void;
}

/** A resource's key as a `HeldList`. */
export const heldList = <K>(resource: Resource<K, Loaded>, key: K): HeldList => ({
  refresh: () => resource.refresh(key),
  data: () => resource.get(key).data,
  clear: () => resource.clear(key),
});

/**
 * Another feature's lists of a project's forge (the Issues view's), which
 * hold the same offer to connect in place of what they list: a saved or
 * removed connection reaches them as it does the PR lists
 * (`forgeConnectionChanged`), and a check asks them again with the PR lists
 * (`checkForgeAgain`), so an offer never outlives the fix in one view only.
 */
export interface ForgeLists {
  /** The project's lists held now (shown, or kept since). */
  held(projectId: string): HeldList[];
  /** The project's forge connection was saved or removed. */
  connectionChanged(projectId: string): void;
}

const otherForgeLists = new Set<ForgeLists>();

/** Keep `lists` in step with the PR lists (`ForgeLists`) until the returned call. */
export function addForgeLists(lists: ForgeLists): Unsubscribe {
  otherForgeLists.add(lists);
  return () => otherForgeLists.delete(lists);
}

/**
 * Ask the project's forge CLI again, afresh: az's login for an Azure DevOps
 * remote, gh's otherwise (the New-task dialog reads either). Then the
 * project's PR lists Dash holds, and other features' (`ForgeLists`). Unlike a saved connection's clear
 * (`forgeConnectionChanged`) they keep what they show while asked, so the
 * offer the person pressed stays put (the header's popover open, its focus
 * inside). A list whose ask failed for another reason (offline, SSO, a rate
 * limit) is cleared if it still holds the offer: kept, it would say "not
 * signed in" of a CLI that now is. A superseded ask (the poll asked meanwhile)
 * is no failure: what superseded it answers.
 */
async function askForgeAgain(projectId: string): Promise<void> {
  const remote = useProjects.getState().projects.find((p) => p.id === projectId)?.gitRemote ?? null;
  if (providerForRemote(remote) === 'ado') await recheckAdo(projectId);
  else await recheckGh();
  const tasks = (useProjects.getState().tasksByProject[projectId] ?? []).map((t) => t.id);
  const held = <K>(resource: Resource<K, Loaded>, key: K) => resource.get(key).status !== 'idle';
  const lists = [
    ...tasks.filter((id) => held(branchPrs, id)).map((id) => heldList(branchPrs, id)),
    ...(held(projectPrList, projectId) ? [heldList(projectPrList, projectId)] : []),
    ...[...otherForgeLists].flatMap((other) => other.held(projectId)),
  ];
  // The relevant PRs hold no offer (a failed ask keeps the last listing): asked again beside.
  const relevant = tasks
    .filter((id) => held(taskRelevant, id))
    .map((id) => taskRelevant.refresh(id));
  const answers = await Promise.allSettled(lists.map((list) => list.refresh()));
  await Promise.allSettled(relevant);
  answers.forEach((answer, i) => {
    const list = lists[i]!;
    const failed = answer.status === 'rejected' && !isAbortError(answer.reason);
    if (failed && standingOffer(list.data())) list.clear();
  });
}

const forgeChecks = singleFlight(askForgeAgain);
const forgeCheckWatchers = new Set<() => void>();
const tellForgeCheckWatchers = () => {
  for (const watcher of forgeCheckWatchers) watcher();
};

/**
 * The person says they signed the forge's CLI in (or installed it) in a
 * terminal, which Dash can't watch: `askForgeAgain`, once per project at a
 * time, so presses in the header, the details and the tab share one check.
 */
export function checkForgeAgain(projectId: string): Promise<void> {
  const joined = forgeChecks.busy(projectId);
  const flight = forgeChecks.run(projectId);
  if (!joined) {
    tellForgeCheckWatchers();
    void flight.then(tellForgeCheckWatchers, tellForgeCheckWatchers);
  }
  return flight;
}

/** Whether the project's `checkForgeAgain` is under way. */
export const checkingForge = (projectId: string): boolean => forgeChecks.busy(projectId);

/** Hear of any project's `checkForgeAgain` starting or ending. */
export function onCheckingForge(listener: () => void): Unsubscribe {
  forgeCheckWatchers.add(listener);
  return () => forgeCheckWatchers.delete(listener);
}

/** The Entra tenant of a project's Azure DevOps organization, when Dash
 *  reaches it through the Azure CLI: what its sign-in offer puts in `az login`. */
export const adoAzTenants: Resource<string, string | null> = createResource({
  name: 'adoAzTenants',
  key: (projectId) => projectId,
  fetch: (projectId) => request('ado:azTenant', projectId),
});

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
      const r = await ipc().invoke('prReview:checkout', { cwd, head });
      return { cwd, head, at: r.success ? (r.data ?? null) : null };
    } catch {
      return { cwd, head, at: null };
    }
  },
});

/** A fetch's outcome; a failure's `error` and `link` are its `Problem`'s. */
export type PrLoadResult =
  | { ok: true; review: PrReview }
  | { ok: false; error: string; link?: FixPage };

/** A fetch's outcome as a value. A superseded one answers with what superseded it. */
async function outcome(target: PrTarget, flight: Promise<PrReview>): Promise<PrLoadResult> {
  try {
    return { ok: true, review: await flight };
  } catch (error) {
    if (isAbortError(error)) return outcome(target, prReviews.ensure(target));
    const { message, link } = problemOf(error);
    return { ok: false, error: message, ...(link ? { link } : {}) };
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
 * that one is made again: a reload waiting on it (a forced one, as after the PR's head moved) then
 * answers with what the PR holds now, not the review from before it.
 */
export function editPrReview(target: PrTarget, edit: (review: PrReview) => PrReview): void {
  const review = prReviews.get(target).data;
  if (!review) return;
  const superseding = prReviews.fetching(target);
  prReviews.set(target, edit(review));
  if (superseding) void prReviews.refresh(target);
}
