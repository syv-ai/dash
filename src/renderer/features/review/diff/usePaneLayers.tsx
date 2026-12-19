import { useMemo } from 'react';
import { commentScope } from '@renderer/features/comments';
import { FileNoteButton, useCommentLayer } from '@renderer/features/comments/views';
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

/** The groups' share: each pane's toolbar buttons and the thread commands
 *  drive the focused group's pane (the one clicked into). */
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

/** What is drawn on the file a pane shows: notes and comments, a PR view's threads over
 *  them, the toolbar's steps and Viewed tick. What sits on the widget is `bound`'s. */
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
  // A file the PR doesn't change takes notes only: the forge has no diff of
  // it to put a comment on.
  const inPr = !pr.review || pr.review.files.some((f) => f.path === filePath);
  const setNewKind = inPr ? pr.setNewKind : null;
  const newKind = inPr ? pr.newKind : 'note';
  const comments = useCommentLayer(
    pane,
    {
      newKind,
      setNewKind,
      noComment:
        pr.setNewKind === null || pr.draftScope === null ? 'no-pr' : inPr ? null : 'not-in-pr',
      canPromote: pr.canPromote && inPr,
      // A PR view's head: the version of the files its line drafts are written on.
      commit: view.kind === 'pr' ? view.head : null,
      submitLabel: (editingKind) => draftSubmitLabel(isPrView, newKind, editingKind),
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
    headerActions: (
      <>
        {comments.enabled && <FileNoteButton onNote={comments.noteOnFile} kind={newKind} />}
        {view.kind === 'pr' && activeTaskId && projectId && nav && (
          <PrFileActions
            pr={view}
            projectId={projectId}
            cwd={cwd}
            taskId={activeTaskId}
            filePath={filePath}
            nav={nav}
          />
        )}
      </>
    ),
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
