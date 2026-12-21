/**
 * The lists Dash holds of a project's forge (the PR lists, the Issues view's),
 * each of which may hold an offer to connect the forge in place of what it
 * lists. Every feature with such lists registers them here (`addForgeLists`),
 * so a saved or removed connection (`forgeConnectionChanged`) and a "Check
 * again" (`checkForgeAgain`) reach all of them alike: an offer never outlives
 * the fix in one view only.
 */
import type { ConnectionNeeded } from '@shared/pr';
import { providerForRemote } from '@shared/urls';
import { isAbortError, singleFlight } from '@renderer/platform';
import type { Loaded, Resource, Unsubscribe } from '@renderer/platform';
import { useProjects } from './projectsStore';
import { recheckAdo, recheckGh } from './resources';

/** One held list of the project's forge, as a check asks it again. */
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

/** The offer to connect a list holds in place of what it lists (`{ unreachable }`), if any. */
export const standingOffer = (data: unknown): ConnectionNeeded | null =>
  (data as { unreachable?: ConnectionNeeded } | null | undefined)?.unreachable ?? null;

/** A feature's lists of a project's forge. */
export interface ForgeLists {
  /** The project's lists a check asks again (shown, or kept with an offer). */
  held(projectId: string): HeldList[];
  /** The project's forge connection was saved or removed: forget what was asked. */
  connectionChanged(projectId: string): void;
}

const registry = new Set<ForgeLists>();

/** Keep `lists` in step with the project's forge connection until the returned call. */
export function addForgeLists(lists: ForgeLists): Unsubscribe {
  registry.add(lists);
  return () => registry.delete(lists);
}

/** A project's forge connection was saved or removed: every feature's lists of it hear so. */
export function forgeConnectionChanged(projectId: string): void {
  for (const lists of registry) lists.connectionChanged(projectId);
}

/**
 * Ask the project's forge CLI again, afresh: az's login for an Azure DevOps
 * remote, gh's otherwise (the New-task dialog reads either). Then every held
 * list of the project. Unlike a saved connection's clear
 * (`forgeConnectionChanged`) they keep what they show while asked, so the
 * offer the person pressed stays put (the header's popover open, its focus
 * inside). A list whose ask failed for another reason (offline, SSO, a rate
 * limit) is cleared if it still holds the offer: kept, it would say "not
 * signed in" of a CLI that now is. A superseded ask (a poll asked meanwhile)
 * is no failure: what superseded it answers.
 */
async function askForgeAgain(projectId: string): Promise<void> {
  const remote = useProjects.getState().projects.find((p) => p.id === projectId)?.gitRemote ?? null;
  if (providerForRemote(remote) === 'ado') await recheckAdo(projectId);
  else await recheckGh();
  const lists = [...registry].flatMap((feature) => feature.held(projectId));
  const answers = await Promise.allSettled(lists.map((list) => list.refresh()));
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
 * time, so presses in the header, the details and the tabs share one check.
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
