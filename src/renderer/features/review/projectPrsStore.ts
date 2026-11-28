import { create } from 'zustand';
import type { PrDetails, RelevantPr } from '@shared/types';
import { isAbortError, singleFlight } from '@renderer/platform';
import { notePrUpdatedAt, prDetails, projectPrList } from './prStore';

/** The store key of a project's PR. */
export const projectPrKey = (projectId: string, number: number): string => `${projectId}:${number}`;

/** A PR's details as last fetched, and the `updatedAt` its listing gave then. */
interface CachedDetails {
  updatedAt: string | null;
  details: PrDetails;
}

/** A project's open PRs as last listed (see `groupProjectPrs`). */
export interface ProjectPrListing {
  /** Newest first; null on a forge Dash has no provider for. */
  prs: RelevantPr[] | null;
  /** Why the latest listing failed, the PRs staying as listed before (none
   *  until one succeeds); null when it didn't. */
  error: string | null;
}

export type PrDetailsResult = { ok: true; details: PrDetails } | { ok: false; error: string };

interface ProjectPrsState {
  /** Per project: its open PRs as last listed. Absent until first listed. */
  lists: Record<string, ProjectPrListing>;
  /** List the project's open PRs; a listing already under way is shared. */
  loadList: (projectId: string) => Promise<void>;
  /** Per project PR (`projectPrKey`): its details as last fetched. */
  details: Record<string, CachedDetails>;
  /**
   * Fetch a project PR's details (forge only, no git), reused while its
   * listing's `updatedAt` stays the same; an `updatedAt` of null (the forge
   * didn't say) can't tell, so it fetches again. A fetch of the same PR at
   * the same `updatedAt` already under way is shared. On failure the last
   * fetched details stay.
   */
  loadDetails: (
    projectId: string,
    number: number,
    updatedAt: string | null,
  ) => Promise<PrDetailsResult>;
}

/** A selector: a project PR's details as last fetched, whatever `updatedAt`
 *  they were fetched at; null until they have been. */
export const prDetailsOf =
  (projectId: string, number: number) =>
  (s: Pick<ProjectPrsState, 'details'>): PrDetails | null =>
    s.details[projectPrKey(projectId, number)]?.details ?? null;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const useProjectPrs = create<ProjectPrsState>(() => ({
  lists: {},
  details: {},

  // Through the PR cache: a listing under way is shared, one that landed lists again.
  loadList: (projectId) => listings.run(projectId),

  loadDetails: (projectId, number, updatedAt) => {
    const key = { projectId, number };
    // The cache refetches details whose listing's `updatedAt` moved (or is unknown).
    notePrUpdatedAt(projectId, { number, updatedAt });
    const settled = async (): Promise<PrDetailsResult> => {
      try {
        return { ok: true, details: await prDetails.ensure(key) };
      } catch (error) {
        // Superseded by a newer ask: answer with what that one fetches.
        return isAbortError(error) ? settled() : { ok: false, error: errorText(error) };
      }
    };
    return settled();
  },
}));

const listings = singleFlight((projectId: string) =>
  projectPrList.refresh(projectId).then(
    () => undefined,
    () => undefined,
  ),
);

// The PR cache is the source: what it holds shows here.
projectPrList.watch((projectId, state) => {
  if (state.status === 'loading' || state.status === 'idle') return;
  const error = state.status === 'error' ? errorText(state.error) : null;
  const prs = state.data === undefined ? [] : state.data;
  useProjectPrs.setState((s) => ({ lists: { ...s.lists, [projectId]: { prs, error } } }));
});
prDetails.watch(({ projectId, number }, state, before) => {
  const details = state.data;
  if (!details || details === before.data) return;
  useProjectPrs.setState((s) => ({
    details: { ...s.details, [projectPrKey(projectId, number)]: { updatedAt: null, details } },
  }));
});
