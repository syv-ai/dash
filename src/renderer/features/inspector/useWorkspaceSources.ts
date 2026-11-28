import { useMemo } from 'react';
import { commentCountsByScope, commentScope, useCommentsStore } from '@renderer/features/comments';
import type { WorkspaceComments, WorkspaceReviews } from '@renderer/features/editor/browser';
import { useGit } from '@renderer/features/git';
import { prKey, unresolvedThreads, usePrReviews } from '@renderer/features/review';

/**
 * What the editor's workspace reads from the features above it: the open
 * task's git status, its comments and the PRs' reviews, each from its store.
 * The sidebar hosts the editor, so it does the handing over.
 */
export function useWorkspaceSources(): {
  gitStatus: ReturnType<typeof useGit.getState>['gitStatus'];
  comments: WorkspaceComments;
  reviews: WorkspaceReviews;
} {
  const gitStatus = useGit((s) => s.gitStatus);
  const byFile = useCommentsStore((s) => s.byFile);
  const comments = useMemo<WorkspaceComments>(
    () => ({
      byFile,
      scopeOf: commentScope,
      countsByScope: commentCountsByScope,
      load: (taskId) => void useCommentsStore.getState().loadForTask(taskId),
      prune: (present) => void useCommentsStore.getState().prune(present),
    }),
    [byFile],
  );
  const byPr = usePrReviews((s) => s.byPr);
  const reviews = useMemo<WorkspaceReviews>(
    () => ({
      of: ({ provider, number }) => byPr[prKey(provider, number)] ?? null,
      unresolved: unresolvedThreads,
      load: (projectId, cwd, number) => usePrReviews.getState().load(projectId, cwd, number),
    }),
    [byPr],
  );
  return { gitStatus, comments, reviews };
}
