/**
 * What the git views read from main, keyed by what they show it for, so a
 * reply for another checkout or commit can never land under this one.
 */
import type { CommitDetail, CommitGraphData, CommitLinks, UpstreamCommits } from '@shared/git';
import type { EditorCommitListItem } from '@shared/editor';
import type { CommitSearch } from '@shared/search';
import { createResource, request } from '@renderer/platform';

/** Commits per page of the commit graph. */
const COMMIT_PAGE_SIZE = 150;

const readPage = (cwd: string, skip: number): Promise<CommitGraphData> =>
  request('git:getCommitGraph', { cwd, limit: COMMIT_PAGE_SIZE, skip });

/** A checkout's commit graph: its first page, read again each time a graph opens on it. */
export const commitGraph = createResource<string, CommitGraphData>({
  name: 'commitGraph',
  key: (cwd) => cwd,
  fetch: (cwd) => readPage(cwd, 0),
  staleMs: 0,
});

/**
 * Read the page after the ones shown. It extends the pages as they stood when
 * it began: a reload of the first page meanwhile drops it (`refresh` with
 * `via`), so the old pages never come back over the new.
 */
export function loadMoreCommits(cwd: string): Promise<CommitGraphData> {
  return commitGraph.refresh(cwd, async (key) => {
    const shown = commitGraph.get(key).data;
    if (!shown) return readPage(key, 0);
    const more = await readPage(key, shown.commits.length);
    if (more.commits.length === 0) return shown;
    return {
      commits: [...shown.commits, ...more.commits],
      totalCount: more.totalCount,
      maxLanes: Math.max(shown.maxLanes, more.maxLanes),
    };
  });
}

/** One commit's message and files. A commit never changes: read once. */
export const commitDetail = createResource<{ cwd: string; hash: string }, CommitDetail>({
  name: 'commitDetail',
  key: ({ cwd, hash }) => `${cwd}\0${hash}`,
  fetch: (args) => request('git:getCommitDetail', args),
});

/** A commit's forge links: its page appears once pushed, so read again each time a card opens. */
export const commitLinks = createResource<{ cwd: string; hash: string }, CommitLinks>({
  name: 'commitLinks',
  key: ({ cwd, hash }) => `${cwd}\0${hash}`,
  fetch: (args) => request('git:commitLinks', args),
  staleMs: 0,
});

/** A checkout's commits its upstream doesn't have, and the upstream's tip; read again when HEAD moves (`gitModule`). */
export const upstreamCommits = createResource<string, UpstreamCommits>({
  name: 'upstreamCommits',
  key: (cwd) => cwd,
  fetch: (cwd) => request('git:getUpstreamCommits', cwd),
  staleMs: 0,
});

/** A checkout's newest commit (null: none yet); read again when HEAD moves (`gitModule`). */
export const lastCommit = createResource<string, EditorCommitListItem | null>({
  name: 'lastCommit',
  key: (cwd) => cwd,
  fetch: async (cwd) => (await request('editor:listCommits', { cwd, limit: 1 }))[0] ?? null,
  staleMs: 0,
});

export interface CommitSearchKey {
  cwd: string;
  query: string;
  /** A PR's commits, base..head; absent: HEAD's. */
  range?: { base: string; head: string };
  /** Search the commits' diffs instead: the slow search, asked apart. */
  changes: boolean;
}

/** Commits whose message, author or sha (or diff) holds a query, searched in main; commits never change, but HEAD moves. */
export const commitSearch = createResource<CommitSearchKey, CommitSearch>({
  name: 'commitSearch',
  key: ({ cwd, query, range, changes }) =>
    [cwd, query, range?.base ?? '', range?.head ?? '', changes ? 'changes' : 'log'].join('\0'),
  fetch: (key) => request('editor:searchCommits', key),
  staleMs: 0,
});
