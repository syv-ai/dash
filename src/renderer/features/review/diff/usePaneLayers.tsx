import { useMemo } from 'react';
import { commentScope } from '@renderer/features/comments';
import { useCommentLayer } from '@renderer/features/comments/views';
import {
  useSignal,
  type EditorLayers,
  type GroupSurface,
  type PaneLayers,
  type PaneSurface,
} from '@renderer/features/editor';
import { CommentsMenu } from '../CommentsMenu';
import { trayNotes } from '../outline';
import { bindReviewPane, type GroupLayers, type ReviewPaneBound } from './paneBinding';
import { PrFileActions } from './PrFileActions';
import { PrThreadOverlay } from './PrThreadOverlay';
import { draftSubmitLabel } from './prViewPolicy';
import { threadMarks } from './threadMarks';
import { usePrView } from './usePrView';
import { useReviewNavigation } from './useReviewNavigation';

/** The groups' share: each pane's toolbar buttons drive the focused group's
 *  pane (the one clicked into), ⌥F9 each pane's own. */
function useGroupLayers({
  view,
  activeTaskId,
  projectId,
  cwd,
  layout,
  openAt,
  openPreview,
}: GroupSurface): GroupLayers {
  const nav = useReviewNavigation({
    view,
    taskId: activeTaskId,
    projectId,
    cwd,
    layout,
    onOpenAt: openAt,
    onOpen: openPreview,
  });
  return view.kind === 'pr' ? nav : null;
}

/**
 * What is drawn on the file a pane shows: your notes and comments, and in a
 * PR's view its review threads over them, with the view's answers to what a
 * new one is (`usePrView`), the toolbar's thread steps and Viewed tick, and
 * below the code the notes still to send. What sits on the pane's Monaco
 * widget is `bound`'s (`bindReviewPane`); this draws what it found.
 */
function usePaneLayers(
  pane: PaneSurface,
  groupNav: GroupLayers,
  bound: ReviewPaneBound,
): PaneLayers {
  const { view, activeTaskId, projectId, cwd, filePath } = pane;
  // A file outside the worktree is in no PR.
  const nav = pane.inWorktree ? groupNav : null;
  const isPrView = view.kind === 'pr';
  // The PR view's review, threads and policy; inert in any other view.
  const pr = usePrView({
    view,
    scope: commentScope(view),
    activeTaskId,
    projectId,
    cwd,
  });
  const comments = useCommentLayer(
    pane,
    {
      newKind: pr.newKind,
      setNewKind: pr.setNewKind,
      canComment: pr.setNewKind !== null && pr.draftScope !== null,
      canPromote: pr.canPromote,
      // A PR view's head: the version of the files its line drafts are written on.
      commit: view.kind === 'pr' ? view.head : null,
      submitLabel: (editingKind) => draftSubmitLabel(isPrView, pr.newKind, editingKind),
    },
    bound.comments,
  );

  const threads = useSignal(bound.threads.threads);
  const marks = useMemo(
    () => [...threadMarks(threads), ...comments.marks],
    [threads, comments.marks],
  );
  // The task's notes still to send: the menu below the code shows with any.
  const unsentNotes = useMemo(() => trayNotes(comments.byFile).unsent.length, [comments.byFile]);

  return {
    commentCount: comments.count,
    headerActions:
      view.kind === 'pr' && activeTaskId && projectId && nav ? (
        <PrFileActions
          pr={view}
          projectId={projectId}
          cwd={cwd}
          taskId={activeTaskId}
          filePath={filePath}
          nav={nav}
        />
      ) : null,
    compose: comments.compose,
    gutter: comments.gutter,
    marks,
    overlays: (
      <>
        {isPrView && pr.threadContext && (
          <PrThreadOverlay
            zones={bound.threads}
            context={pr.threadContext}
            editor={pane.editor}
            area={pane.area}
          />
        )}
        {comments.overlay}
      </>
    ),
    footer:
      comments.enabled && unsentNotes > 0 && !isPrView && activeTaskId ? (
        <CommentsMenu
          taskId={activeTaskId}
          unsent={unsentNotes}
          onNavigate={pane.onNavigateToComment}
        />
      ) : null,
  };
}

/** The editor's layers in a task: comments, and a PR's review over them. */
export const paneLayers: EditorLayers<GroupLayers, ReviewPaneBound> = {
  useGroups: useGroupLayers,
  bindPane: bindReviewPane,
  usePane: usePaneLayers,
};
