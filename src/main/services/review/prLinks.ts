import type { PrRef } from '@shared/pr';
import { prOfCheckout } from '@shared/urls';
import { createdPrs, opensPr, type ToolCall } from './createdPrs';
import type { PrSnapshot, TaskPrsRepo } from './taskPrsRepo';

/** Where a task's PR links are kept, and who hears they changed. */
export interface PrLinkDeps {
  repo(): TaskPrsRepo;
  /** Tell the renderer task `taskId`'s links changed (`pr:linkedChanged`). */
  changed(taskId: string): void;
}

/** {@link PrLinkDeps}, and where a task's session opens its PRs. */
export interface CreatedPrDeps extends PrLinkDeps {
  /** The task's checkout and its project's remote; null for a task that's gone. */
  checkout(taskId: string): { cwd: string; remote: string | null } | null;
  /** The repository gh resolves for checkout `cwd` (`getGithubCheckoutRepoUrl`). */
  ghRepoUrl(cwd: string): Promise<string | null>;
}

/** Link `pr` to the task, with its snapshot when at hand, and tell the
 *  renderer; false when it already was. */
export function linkPr(
  taskId: string,
  pr: PrRef,
  snapshot: PrSnapshot | null,
  deps: PrLinkDeps,
): boolean {
  const added = deps.repo().add(taskId, pr, snapshot);
  if (added) deps.changed(taskId);
  return added;
}

/** Unlink `pr` from the task and tell the renderer; false when it wasn't linked. */
export function unlinkPr(taskId: string, pr: PrRef, deps: PrLinkDeps): boolean {
  const removed = deps.repo().remove(taskId, pr);
  if (removed) deps.changed(taskId);
  return removed;
}

/**
 * Link to task `taskId` the PRs of its checkout's repository that a finished
 * tool call of its session (or a subagent's) opened (`createdPrs`,
 * `prOfCheckout`). No
 * snapshot: the next read of the task's PRs takes one.
 */
export async function linkCreatedPrs(
  taskId: string,
  call: ToolCall,
  deps: CreatedPrDeps,
): Promise<void> {
  if (!opensPr(call)) return;
  const checkout = deps.checkout(taskId);
  if (!checkout) return;
  for (const created of createdPrs(call, checkout.remote)) {
    // Origin answers when gh can't say here, unlike for a URL someone pastes:
    // this URL is what gh itself just printed for this checkout, and a link
    // dropped because the follow-up lookup failed for a moment is never asked
    // for again.
    const pr =
      'pr' in created
        ? created.pr
        : await prOfCheckout(created.url, checkout.remote, () => deps.ghRepoUrl(checkout.cwd));
    if (pr) linkPr(taskId, pr, null, deps);
  }
}
