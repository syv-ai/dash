import { useMemo } from 'react';
import { commentCountsByScope, commentScope, useCommentsStore } from '@renderer/features/comments';
import {
  connectWorkspaceHost,
  editorWorkspace,
  type WorkspaceComments,
  type WorkspaceReviews,
} from '@renderer/features/editor/browser';
import { useGit } from '@renderer/features/git';
import {
  heldPrReview,
  reloadPrReview,
  unresolvedThreads,
  usePrReviewsOf,
  useReviewModes,
} from '@renderer/features/review';
import { onSelect, type StoreModule } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';

/**
 * What the editor's workspace is given of the features above it, outside
 * React: the PRs' reviews, the comments' scopes and upkeep as it asks for
 * them, review mode's say when a view is dropped, and the open task's git
 * status as it changes. The sidebar hosts the editor, so
 * it does the handing over.
 */
export const workspaceHostModule: StoreModule = {
  name: 'workspaceHost',
  after: ['projects', 'git', 'comments', 'review', 'editorWorkspace'],
  init({ add }) {
    add(
      connectWorkspaceHost({
        reviewOf: (projectId, cwd, pr) => heldPrReview({ projectId, cwd, number: pr.number }),
        loadReview: (projectId, cwd, number) => reloadPrReview({ projectId, cwd, number }),
        scopeOf: commentScope,
        pruneComments: (taskId, present) => void useCommentsStore.getState().prune(taskId, present),
        // Review mode decides the view: it may want its PR's back.
        viewDropped: (taskId) => useReviewModes.getState().reconcile(taskId),
      }),
    );
    // The open task's notes and PR drafts: the editor's "n to send" and the
    // PR list's per-PR counts read them.
    add(
      onSelect(
        useProjects,
        (s) => selectActiveTask(s)?.id ?? null,
        (taskId) => {
          if (taskId && useCommentsStore.getState().taskId !== taskId) {
            void useCommentsStore.getState().loadForTask(taskId);
          }
        },
        { immediate: true },
      ),
    );
    add(
      onSelect(
        useGit,
        (s) => s.gitStatus,
        (gitStatus) => editorWorkspace.setGitStatus(gitStatus),
        { immediate: true },
      ),
    );
  },
};

/**
 * What the editor's workspace reads, as the sidebar renders, of the features
 * above it: the open task's comments and the PRs' reviews, each from its store.
 */
export function useWorkspaceSources(): {
  comments: WorkspaceComments;
  reviews: WorkspaceReviews;
} {
  const byFile = useCommentsStore((s) => s.byFile);
  const comments = useMemo<WorkspaceComments>(
    () => ({ byFile, scopeOf: commentScope, countsByScope: commentCountsByScope }),
    [byFile],
  );
  const held = usePrReviewsOf();
  const reviews = useMemo<WorkspaceReviews>(
    () => ({ of: held.of, unresolved: unresolvedThreads }),
    [held],
  );
  return { comments, reviews };
}
