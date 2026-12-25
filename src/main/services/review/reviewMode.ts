import {
  samePr,
  type PrRef,
  type PrsUnreachable,
  type RelevantPrs,
  type TaskPrs,
} from '@shared/pr';
import { caught } from '@shared/caught';
import { connectionNeededFor } from '@shared/forgeConnection';
import { IpcError } from '@main/utils/errors';
import { UnsupportedForgeError } from '@main/services/forge';

/** What review mode takes: where it is kept, and the task's relevant PRs. */
export interface ReviewModeDeps {
  /** The PR the task is in review mode for (`taskReviewModesRepo`), or null. */
  storedMode(taskId: string): PrRef | null;
  storeMode(taskId: string, pr: PrRef | null): void;
  /** The open PRs from and into the task's live branch, and linked to it. Rejects when the
   *  forge can't be asked (no remote, ADO not configured, gh offline). */
  relevantPrs(taskId: string): Promise<RelevantPrs>;
  /** The PRs linked to the task (`task_prs`). */
  linkedPrs(taskId: string): PrRef[];
}

/** Review mode for `mode` holds while the PR is open and from or into the
 *  task's branch, or linked to the task: merged, closed, or the branch moved
 *  off it (or the link gone), it ends. While the linked PRs couldn't be read
 *  (`linked` null), a mode on one of the task's `links` holds: a failed read
 *  says nothing about the PR. */
export function reviewModeHolds(
  mode: PrRef,
  relevant: RelevantPrs,
  links: readonly PrRef[],
): boolean {
  const linked = relevant.linked ?? links;
  return [...relevant.from, ...relevant.into, ...linked].some((p) => samePr(p, mode));
}

/** The stored mode, ended (and cleared) when it no longer holds. */
function liveMode(taskId: string, relevant: RelevantPrs, deps: ReviewModeDeps): PrRef | null {
  const stored = deps.storedMode(taskId);
  if (!stored || reviewModeHolds(stored, relevant, deps.linkedPrs(taskId))) return stored;
  deps.storeMode(taskId, null);
  return null;
}

/** Why `relevantPrs` rejected (see `PrsUnreachable`), by the error's IPC code. */
const unreachable = (err: unknown): PrsUnreachable =>
  (err instanceof IpcError && connectionNeededFor(err.code)) || 'failed';

/** A project on no forge Dash has a provider for has no PRs, as `pr:forCheckout` says. */
const NO_FORGE: RelevantPrs = { branch: null, from: [], into: [], linked: [] };

/**
 * The task's relevant PRs and the PR it is in review mode for, ending a mode
 * that no longer holds. When the forge can't be asked, `relevant` is null,
 * `unreachable` says why, and the mode stays as stored: a failed ask says
 * nothing about the PR. On no forge Dash has a provider for, the listing is
 * empty and the mode stays too: a remote that reads as none for a moment
 * shouldn't end every task's review.
 */
export async function settleReviewMode(taskId: string, deps: ReviewModeDeps): Promise<TaskPrs> {
  let relevant: RelevantPrs;
  try {
    relevant = await deps.relevantPrs(taskId);
  } catch (err) {
    const mode = deps.storedMode(taskId);
    if (err instanceof UnsupportedForgeError)
      return { relevant: NO_FORGE, unreachable: null, mode };
    caught('reviewMode.relevantPrs', err);
    return { relevant: null, unreachable: unreachable(err), mode };
  }
  return { relevant, unreachable: null, mode: liveMode(taskId, relevant, deps) };
}

/**
 * The PR `dashctl review` works on without `--number`: the one the
 * task is in review mode for, else the newest open PR from its branch, else
 * null. When the forge can't be asked, a stored mode still answers; without
 * one the forge's error does.
 */
export async function defaultReviewPr(taskId: string, deps: ReviewModeDeps): Promise<PrRef | null> {
  let relevant: RelevantPrs;
  try {
    relevant = await deps.relevantPrs(taskId);
  } catch (err) {
    const stored = deps.storedMode(taskId);
    if (stored) return stored;
    throw err;
  }
  const mode = liveMode(taskId, relevant, deps);
  if (mode) return mode;
  const own = relevant.from[0];
  return own ? { provider: own.provider, number: own.number } : null;
}
