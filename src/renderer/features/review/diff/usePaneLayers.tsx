import { useEffect, useMemo } from 'react';
import { commentScope } from '@renderer/features/comments';
import { useCommentLayer } from '@renderer/features/comments/views';
import type {
  EditorLayers,
  GroupSurface,
  PaneLayers,
  PaneSurface,
} from '@renderer/features/editor';
import { CommentsMenu } from '../CommentsMenu';
import { trayNotes } from '../outline';
import { PrFileActions } from './PrFileActions';
import { PrThreadOverlay } from './PrThreadOverlay';
import { draftSubmitLabel } from './prViewPolicy';
import { threadMarks } from './threadMarks';
import { usePrView } from './usePrView';
import { useReviewNavigation, type ReviewNav } from './useReviewNavigation';

/** A PR view's next/previous thread or draft across the groups; null in any
 *  other view. */
type GroupLayers = ReviewNav | null;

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
 * below the code the notes still to send.
 */
function usePaneLayers(pane: PaneSurface, groupNav: GroupLayers): PaneLayers {
  const { view, activeTaskId, projectId, cwd, filePath, isFileLoaded, modifiedEditor, monaco } =
    pane;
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
    filePath,
    isFileLoaded,
  });
  const comments = useCommentLayer(pane, {
    newKind: pr.newKind,
    setNewKind: pr.setNewKind,
    canComment: pr.setNewKind !== null && pr.draftScope !== null,
    canPromote: pr.canPromote,
    // A PR view's head: the version of the files its line drafts are written on.
    commit: view.kind === 'pr' ? view.head : null,
    submitLabel: (editingKind) => draftSubmitLabel(isPrView, pr.newKind, editingKind),
  });

  // The PR view's next/previous thread or draft: the pane lends its editor.
  const attach = nav?.attach;
  const { group } = pane;
  useEffect(() => {
    if (!attach || !modifiedEditor || !monaco) return;
    return attach(group, modifiedEditor, monaco);
  }, [attach, group, modifiedEditor, monaco]);

  const marks = useMemo(
    () => [...threadMarks(pr.inlineThreads), ...comments.marks],
    [pr.inlineThreads, comments.marks],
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
            threads={pr.inlineThreads}
            context={pr.threadContext}
            modifiedEditor={modifiedEditor}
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
export const paneLayers: EditorLayers<GroupLayers> = {
  useGroups: useGroupLayers,
  // Comments and PR threads bind here once they are extensions (8.7).
  bindPane: () => ({ extensions: [] }),
  usePane: usePaneLayers,
};
