import type { FileChange, RepoListing } from '@shared/types';
import { createResource, ipc } from '@renderer/platform';
import { frozenCommit, type CommitSummary, type EditorView } from '../types';

/*
 * The view-dependent git reads, as resources: a commit's or PR's changed
 * files, a tree's paths, a branch's commits. Components read them with
 * `useResource` (`useEditorViewData`); the workspace store follows them for
 * what it does once a view's files are in (`workspace.ts`). A read git cannot
 * answer lands as nothing, never as an error.
 */

const NO_FILES: FileChange[] = [];
const NO_LISTING: RepoListing = { files: [], dirs: [] };
const NO_COMMITS: CommitSummary[] = [];

/** The files a commit changed against `base` (absent: its parent). */
export interface CommitFilesKey {
  cwd: string;
  hash: string;
  base?: string;
}

export const commitFiles = createResource<CommitFilesKey, FileChange[]>({
  name: 'editor.commitFiles',
  key: ({ cwd, hash, base }) => JSON.stringify([cwd, hash, base ?? null]),
  fetch: async ({ cwd, hash, base }) => {
    const r = await ipc().editorListFilesInCommit({ cwd, hash, base });
    return r.success && r.data ? r.data : NO_FILES;
  },
});

/** A tree's paths: the working tree's (`hash` null), or a commit's. */
export interface RepoListingKey {
  cwd: string;
  hash: string | null;
}

export const repoListing = createResource<RepoListingKey, RepoListing>({
  name: 'editor.repoListing',
  key: ({ cwd, hash }) => JSON.stringify([cwd, hash]),
  // Read again whenever someone starts showing it: nothing watches a tree
  // nobody shows.
  staleMs: 0,
  fetch: async ({ cwd, hash }) => {
    const source =
      hash === null ? ({ kind: 'working' } as const) : ({ kind: 'commit', hash } as const);
    const r = await ipc().editorListRepoFiles({ cwd, source });
    return r.success && r.data ? r.data : NO_LISTING;
  },
});

/** The newest `limit` commits of HEAD at `cwd`, or of `range` (a PR's
 *  base..head). `headSha` only names the read: a head that moved is another
 *  key, so the list is read again. */
export interface CommitsKey {
  cwd: string;
  limit: number;
  headSha?: string | null;
  range?: { base: string; head: string };
}

export const commitList = createResource<CommitsKey, CommitSummary[]>({
  name: 'editor.commits',
  key: ({ cwd, limit, headSha, range }) =>
    JSON.stringify([cwd, limit, headSha ?? null, range?.base ?? null, range?.head ?? null]),
  staleMs: 0,
  fetch: async ({ cwd, limit, range }) => {
    const r = await ipc().editorListCommits({ cwd, limit, range });
    return r.success && r.data ? r.data : NO_COMMITS;
  },
});

/** The key of the files `view` changes; null for the working views (git status has those). */
export function commitFilesKey(cwd: string, view: EditorView): CommitFilesKey | null {
  const frozen = frozenCommit(view);
  return frozen ? { cwd, hash: frozen.hash, base: frozen.base } : null;
}

/** The key of the tree `view` lists: a frozen view's commit, else the working tree. */
export function repoListingKey(cwd: string, view: EditorView): RepoListingKey {
  return { cwd, hash: frozenCommit(view)?.hash ?? null };
}
