import type { DiffComment } from '@shared/types';
import { commentCountsByScope, commentScope, useCommentsStore } from '@renderer/features/comments';
import { connectWorkspaceHost } from '@renderer/features/editor/browser';
import { gitStatus } from '@renderer/features/git';
import {
  heldPrReview,
  onPrReviewData,
  reloadPrReview,
  unresolvedThreads,
  useReviewModes,
} from '@renderer/features/review';
import { onSelect, type StoreModule } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';

const NO_COMMENTS: Readonly<Record<string, DiffComment[]>> = {};

/**
 * The editor's workspace port (`WorkspaceHost`), connected to the features
 * above the editor: git's status, the comments and their upkeep, the PRs'
 * reviews, and review mode's say when a view is dropped. The sidebar hosts
 * the editor, so it does the connecting; it also loads the open task's
 * comments, which the editor and the PR lists read.
 */
export const workspaceHostModule: StoreModule = {
  name: 'workspaceHost',
  after: ['projects', 'git', 'comments', 'review', 'editorWorkspace'],
  init({ add }) {
    add(
      connectWorkspaceHost({
        // The checkout's own status, or none until it is in.
        gitStatus: (cwd) => gitStatus.get(cwd).data ?? null,
        commentsByFile: (taskId) => {
          const comments = useCommentsStore.getState();
          return comments.taskId === taskId ? comments.byFile : NO_COMMENTS;
        },
        scopeOf: commentScope,
        countsByScope: commentCountsByScope,
        pruneComments: (taskId, present) => void useCommentsStore.getState().prune(taskId, present),
        reviewOf: (projectId, cwd, pr) => heldPrReview({ projectId, cwd, number: pr.number }),
        loadReview: (projectId, cwd, number) => reloadPrReview({ projectId, cwd, number }),
        unresolved: unresolvedThreads,
        // Review mode decides the view: it may want its PR's back.
        viewDropped: (taskId) => useReviewModes.getState().reconcile(taskId),
        subscribe: (listener) => {
          const stops = [
            gitStatus.watch((_cwd, now, was) => {
              if (now.data !== was.data) listener();
            }),
            useCommentsStore.subscribe(listener),
            onPrReviewData(listener),
          ];
          return () => stops.forEach((stop) => stop());
        },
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
  },
};
