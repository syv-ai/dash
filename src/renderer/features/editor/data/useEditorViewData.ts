import { useMemo } from 'react';
import type { FileChange } from '@shared/git';
import type { RepoListing } from '@shared/editor';
import { useTreeWatch } from '@renderer/features/files';
import { useResource, type ShownState } from '@renderer/platform';
import { frozenCommit, type CommitSummary, type EditorView } from '../types';
import {
  commitFiles,
  commitFilesKey,
  commitList,
  repoListing,
  repoListingKey,
} from './viewResources';

const NO_FILES: FileChange[] = [];
const NO_LISTING: RepoListing = { files: [], dirs: [] };
const NO_COMMITS: CommitSummary[] = [];
const HISTORY_COMMITS = 50;

export interface EditorViewData {
  changedFiles: FileChange[];
  changedFilesLoading: boolean;
  repoPaths: string[];
  repoPathsLoading: boolean;
  /** Directories git lists as one entry (symlinked ones): the tree lists
   *  them lazily. */
  repoDirs: string[];
  /** The working tree's gitignored files and folders, read with its paths
   *  (none for a commit's tree). */
  repoIgnored: RepoListing;
  /** The changed files and repo paths answer the current view. */
  settled: boolean;
  commits: CommitSummary[];
  commitsLoading: boolean;
}

/** Which reads run: the editor's files, and History's (the commit list and
 *  the picked commit's files, listed under it with the editor closed too). */
export interface ViewDataEnabled {
  files: boolean;
  commits: boolean;
}

/** A read that is off (no key), or whose own answer is in. */
const answered = (state: ShownState<unknown>, on: boolean) =>
  !on || (!state.placeholder && (state.status === 'ready' || state.status === 'error'));

/** The view-dependent git reads (a commit's or PR's files, repo paths,
 *  commits) behind one hook. Without `git` only the folder's files are
 *  listed; the commit list is read again when `headSha` moves. */
export function useEditorViewData(
  cwd: string,
  view: EditorView,
  workingFiles: FileChange[],
  headSha: string | null,
  git: boolean,
  enabled: ViewDataEnabled = { files: true, commits: true },
): EditorViewData {
  const frozen = frozenCommit(view) !== null;
  // A frozen view's changed files serve the editor and History alike; its
  // whole tree (the repo listing) only the editor.
  const listsCommitFiles = frozen && (enabled.files || enabled.commits);
  const changed = useResource(commitFiles, listsCommitFiles ? commitFilesKey(cwd, view) : null, {
    keepPrevious: true,
  });

  // The working tree's listing follows the disk: a file made, deleted or
  // moved out by anyone reloads it (git status alone misses a listed path
  // going away, and ignored files entirely). This holds the folder's watch;
  // the workspace's module reads the listing again on each change.
  useTreeWatch(cwd, enabled.files && !frozen);
  const listing = useResource(repoListing, enabled.files ? repoListingKey(cwd, view) : null, {
    keepPrevious: true,
  });

  const listsCommits = git && enabled.commits;
  const commits = useResource(
    commitList,
    listsCommits ? { cwd, limit: HISTORY_COMMITS, headSha } : null,
    { keepPrevious: true },
  );

  // A frozen view's files load with the editor or History; until then, none.
  const changedFiles = listsCommitFiles
    ? (changed.data ?? NO_FILES)
    : view.kind === 'working'
      ? workingFiles
      : NO_FILES;
  const changedFilesLoading = listsCommitFiles && changed.status === 'loading';
  const settled = answered(changed, listsCommitFiles) && answered(listing, enabled.files);
  const tree = listing.data ?? NO_LISTING;
  const commitsData = commits.data ?? NO_COMMITS;
  const repoPathsLoading = listing.status === 'loading';
  const commitsLoading = commits.status === 'loading';

  return useMemo(
    () => ({
      changedFiles,
      changedFilesLoading,
      repoPaths: tree.files,
      repoPathsLoading,
      repoDirs: tree.dirs,
      repoIgnored: tree.ignored ?? NO_LISTING,
      settled,
      commits: commitsData,
      commitsLoading,
    }),
    [
      changedFiles,
      changedFilesLoading,
      tree,
      repoPathsLoading,
      settled,
      commitsData,
      commitsLoading,
    ],
  );
}
