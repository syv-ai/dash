import type { RepoListing } from '@shared/editor';
import { createResource, request } from '@renderer/platform';

/** A tree's paths: the working tree's (`hash` null), or a commit's. */
export interface RepoListingKey {
  cwd: string;
  hash: string | null;
}

/** Follows the disk while someone holds the folder's tree watch (`useTreeWatch`). */
export const repoListing = createResource<RepoListingKey, RepoListing>({
  name: 'files.repoListing',
  key: ({ cwd, hash }) => JSON.stringify([cwd, hash]),
  // Read again whenever someone starts showing it: nothing watches a tree
  // nobody shows.
  staleMs: 0,
  fetch: ({ cwd, hash }) => {
    const source =
      hash === null ? ({ kind: 'working' } as const) : ({ kind: 'commit', hash } as const);
    return request('editor:listRepoFiles', { cwd, source });
  },
});
