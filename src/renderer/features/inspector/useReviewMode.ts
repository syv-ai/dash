import { useEffect, useMemo } from 'react';
import type { PrRef, PrReview, RelevantPrs, Task } from '@shared/types';
import { parsePrScope } from '@shared/prScope';
import {
  ensurePrReview,
  modeOf,
  useBranchPrs,
  usePrReview,
  useReviewModes,
  unresolvedThreads,
  branchPr,
  type BranchPr,
  firstOpenThread,
  threadRange,
  useTaskPrs,
} from '@renderer/features/review';
import type { EditorWorkspace } from '@renderer/features/editor/browser';
import type { PrEntry } from '@renderer/features/git/views';
import type { CommitSummary, EditorView } from '@renderer/features/editor';
import type { OpenOptions } from '@renderer/features/files';
import { usePrCommits, openFileAt } from '@renderer/features/editor';
import {
  firstChangedTreeFile,
  segmentOnMode,
  viewForMode,
  viewOnSegment,
  type CodeSegment,
} from './sidebarState';
import type { ReviewLanding } from '@renderer/features/review';

const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };

/** What review mode needs of the task sidebar it runs in. */
export interface ReviewModeSidebar {
  /** The view the sidebar shows now, ahead of the render that shows it. */
  currentSegment: () => CodeSegment | 'details';
  /** Show a view (also where Details returns to). */
  showSegment: (next: CodeSegment) => void;
  /** Open a file in the editor, expanding the sidebar. */
  openFile: (path: string, opts?: OpenOptions) => void;
  /** Expand on the editor as it is. */
  openEditor: () => void;
}

export interface ReviewMode {
  /** The PR the task is in review mode for; null in normal mode (and until
   *  main has said). */
  mode: PrRef | null;
  /** That PR's review as last fetched. */
  review: PrReview | null;
  /** The open PRs from and into the branch; null until first listed. */
  relevant: RelevantPrs | null;
  /** List the relevant PRs again (the PRs view showing). */
  refreshPrs: () => void;
  /** The branch's own PR and its unresolved threads (the rail's PRs badge). */
  own: (BranchPr & { threads: number }) | null;
  /** History's row for the branch's own PR (normal mode only). */
  historyPr: PrEntry | null;
  /** In review mode, History's commits: the PR's. Null in normal mode. */
  commits: { commits: CommitSummary[]; loading: boolean } | null;
  /** Enter review mode for `pr`, on Overview or the view given. */
  enter: (pr: PrRef, on?: ReviewLanding) => void;
  exit: () => void;
  /** Open a file of the PR in the PR's view. */
  openFile: (path: string, opts?: OpenOptions) => void;
  /** Expand on a re-picked narrow view, when review mode decides what opens
   *  (Overview and Files: the PR's first changed file; Threads: the first
   *  open thread's, at its line). False: it doesn't. */
  expandOn: (on: CodeSegment) => boolean;
  /** What picking a view does to the editor's view (leaving History). */
  onSegment: (to: CodeSegment) => void;
  /** Show a draft or note where it was written: a PR's in review mode for
   *  that PR (entering it), any other outside review mode (leaving it). */
  navigate: (scope: string, path: string, commentId: string) => void;
}

/**
 * Review mode in the task sidebar (spec Revision 3): entering and exiting,
 * the surface the mode's machine moves (`reviewMode`: the editor following
 * the mode's PR, Overview being the mode's alone), the branch's own PR (one
 * source for the rail's PRs badge and History's row), and the PR's commits
 * for History. The rules are `sidebarState`'s; this applies them to the
 * sidebar's segment and the editor's workspace.
 */
export function useReviewMode(
  task: Pick<Task, 'id' | 'branch' | 'path' | 'projectId'>,
  ws: Pick<EditorWorkspace, 'currentView' | 'selectView' | 'showPr' | 'revealComment'>,
  sidebar: ReviewModeSidebar,
): ReviewMode {
  const taskPrs = useTaskPrs(task);
  const mode = taskPrs.mode ?? null;
  const reviewing = mode !== null;
  const { projectId, path: cwd } = task;
  const review = usePrReview(mode ? { projectId, cwd, number: mode.number } : null);
  const { currentView, selectView, showPr } = ws;
  const { currentSegment, showSegment } = sidebar;

  // ── The branch's own PR: the rail's PRs badge and History's row ──
  const detected = useBranchPrs(task.id)?.current;
  const ownPr = branchPr(taskPrs.relevant, detected);
  // Reading its review fetches it once if nothing has yet (D123).
  const ownTarget = ownPr ? { projectId, cwd, number: ownPr.number } : null;
  const ownReview = usePrReview(ownTarget);
  const ownThreads = ownReview ? unresolvedThreads(ownReview).length : 0;

  // The editor and the sidebar follow review mode (`reviewMode`'s machine says
  // when; the rules are `sidebarState`'s, applied to what shows now): the
  // PR's view at its loaded head while in it (a push re-points it), never a
  // PR's view out of it, and however the mode ends (✕, main ending it, a
  // save main refused, a jump to a note outside the PR) the one exit rule.
  // A task found in review mode, or entering it, shows Overview (or the view
  // it was entered on); Overview and Threads are the mode's alone, so ending
  // the mode leaves them for Files. The workspace and the sidebar say what
  // shows now, ahead of the render: two changes in one tick (an exit, then a
  // jump) must not read the same render.
  useEffect(
    () =>
      useReviewModes.getState().attach(task.id, {
        showPr: (pr, { at, signal, overCommit }) => {
          if (overCommit || viewForMode({ mode: pr, view: currentView(), review: at }) === 'pr') {
            void showPr(pr, signal);
          }
        },
        showWorking: (ended) => {
          const view = currentView();
          if (viewForMode({ mode: null, ended, view, review: null }) === 'working') {
            selectView(WORKING);
          }
        },
        showSegment: (on, landOn) => {
          const segment = currentSegment();
          const next =
            landOn ?? segmentOnMode({ segment, was: on === 'exit', now: on === 'enter' });
          if (next !== segment && next !== 'details') showSegment(next);
        },
      }),
    [task.id, currentView, selectView, showPr, currentSegment, showSegment],
  );

  const modes = () => useReviewModes.getState();
  const enter = (pr: PrRef, on?: ReviewLanding) => modes().setMode(task.id, pr, on);
  const exit = () => modes().setMode(task.id, null);
  /** The mode's PR's view, over a commit picked in History too. */
  const showModePr = () => modes().showPr(task.id);
  const openFile = (path: string, opts?: OpenOptions) => {
    showModePr();
    sidebar.openFile(path, opts ?? { preview: true });
  };

  // History: in review mode the PR's commits (base..head, read from the checkout).
  const prRange = useMemo(
    () => (review ? { number: review.number, base: review.base, head: review.head } : null),
    [review],
  );
  const prCommits = usePrCommits(task.path, prRange);

  const historyPr: PrEntry | null =
    !reviewing && ownPr
      ? {
          number: ownPr.number,
          title: ownPr.title,
          body: ownReview?.body ?? null,
          threads: ownReview ? ownThreads : null,
          additions: ownPr.additions ?? null,
          deletions: ownPr.deletions ?? null,
          onPeek: () => {
            // A fetch that failed is tried again.
            if (!ownReview && ownTarget) void ensurePrReview(ownTarget);
          },
          onOpen: () => enter(ownPr),
        }
      : null;

  return {
    mode,
    review,
    relevant: taskPrs.relevant,
    refreshPrs: taskPrs.refresh,
    own: ownPr && { ...ownPr, threads: ownThreads },
    historyPr,
    commits: prRange ? prCommits : null,
    enter,
    exit,
    openFile,
    expandOn: (on) => {
      if (!mode || on === 'history') return false;
      if (on === 'threads') {
        const thread = review && firstOpenThread(review.threads);
        if (!thread) return true;
        showModePr();
        openFileAt(thread.path, threadRange(thread));
        return true;
      }
      const path = firstChangedTreeFile(review?.files.map((f) => f.path) ?? []);
      if (path) openFile(path);
      else sidebar.openEditor();
      return true;
    },
    onSegment: (to) => {
      const next = viewOnSegment({ reviewing, to, viewKind: currentView().kind });
      if (next === 'working') selectView(WORKING);
      else if (next === 'pr') showModePr();
    },
    navigate: (scope, path, commentId) => {
      // A PR's note shows in review mode for that PR, and review mode shows
      // its PR only: a note written elsewhere (the working tree, a commit)
      // is shown outside it, the exit moving the editor first. The note
      // reveals once its view shows.
      const pr = parsePrScope(scope);
      if (pr) {
        enter(pr);
        showModePr();
      } else {
        if (modeOf(task.id)) exit();
        if (scope.startsWith('commit:')) selectView({ kind: 'commit', hash: scope.slice(7) });
        else if (currentView().kind !== 'working') selectView(WORKING);
      }
      ws.revealComment(path, commentId, scope);
      sidebar.openEditor();
    },
  };
}

/** The view the task sidebar opens on: Overview for a task already in
 *  review mode (as far as the store knows), else Files. */
export function initialSegment(taskId: string): 'overview' | 'files' {
  const mode = modeOf(taskId);
  return segmentOnMode({
    segment: 'files',
    was: undefined,
    now: mode === undefined ? undefined : mode !== null,
  });
}
