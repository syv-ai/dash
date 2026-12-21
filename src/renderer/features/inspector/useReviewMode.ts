import { useMemo } from 'react';
import type { PrRef, PrReview, PrState, RelevantPrs } from '@shared/pr';
import type { Task } from '@shared/types';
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
  REVIEW_EXIT,
  REVIEW_NEXT_FILE,
  REVIEW_PREV_FILE,
  useTaskPrs,
  shownPrState,
  type TaskPrsView,
} from '@renderer/features/review';
import type { EditorWorkspace } from '@renderer/features/editor/browser';
import type { PrEntry } from '@renderer/features/git/views';
import type { CommitSummary } from '@renderer/features/editor';
import { treeOrder, type OpenOptions } from '@renderer/features/files';
import { activePath, openFileAt, useRangeCommits, WORKING_VIEW } from '@renderer/features/editor';
import { cycleStep } from '@renderer/lib';
import type { Handlers } from '@renderer/state/keyboard';
import { firstChangedTreeFile, editorViewOnPick } from './sidebarState';
import type { TabView } from './sidebarViews';
import type { ReviewLanding } from '@renderer/features/review';
import { viewOfScope } from '@renderer/features/comments';

/** History's PR row as data: its state in place of the icon drawn from it. */
export type HistoryPr = Omit<PrEntry, 'icon'> & { state: PrState };

/** What review mode needs of the task sidebar it runs in. */
export interface ReviewModeSidebar {
  /** Open a file in the editor, expanding the sidebar. */
  openFile: (path: string, opts?: OpenOptions) => void;
  /** Expand on the editor as it is. */
  openEditor: () => void;
}

export interface ReviewMode {
  /** The PR the task is in review mode for; null in normal mode (and until
   *  main has said). */
  mode: PrRef | null;
  review: PrReview | null;
  /** The open PRs from and into the branch; null until first listed. */
  relevant: RelevantPrs | null;
  /** List the relevant PRs again (the PRs view showing). */
  refreshPrs: () => void;
  /** The branch's own PR and its unresolved threads (the rail's PRs badge). */
  own: (BranchPr & { threads: number }) | null;
  /** History's row for the branch's own PR (normal mode only), but for its
   *  icon, which the view draws from `state`. */
  historyPr: HistoryPr | null;
  /** In review mode, History's commits: the PR's. Null in normal mode. */
  commits: { commits: CommitSummary[]; loading: boolean } | null;
  /** Enter review mode for `pr`, on Overview or the view given. */
  enter: (pr: PrRef, on?: ReviewLanding) => void;
  exit: () => void;
  openFile: (path: string, opts?: OpenOptions) => void;
  /** Expand on a re-picked narrow view, when review mode decides what opens
   *  (Overview and Files: the PR's first changed file; Threads: the first
   *  open thread's, at its line). False: it doesn't. */
  expandOn: (on: TabView) => boolean;
  /** What picking a view does to the editor's view (leaving History). */
  onPickView: (to: TabView) => void;
  /** Show a draft or note where it was written: a PR's in review mode for
   *  that PR (entering it), any other outside review mode (leaving it). */
  navigate: (scope: string, path: string, commentId: string) => void;
  /** Review mode's file steps and leaving, as the sidebar answers them; none in normal mode. */
  handlers: Handlers;
}

/** What review mode reads of the PR cache and the checkout, each render. */
export interface ReviewModeReads {
  taskPrs: TaskPrsView;
  /** The mode's PR's review; null in normal mode and until fetched. */
  review: PrReview | null;
  /** The branch's own PR (`branchPr`), and its review. */
  ownPr: BranchPr | null;
  ownReview: PrReview | null;
  /** The commits of the review's base..head. */
  prCommits: { commits: CommitSummary[]; loading: boolean };
}

/**
 * What review mode reads, by key: the mode's PR's review, the branch's own PR
 * (`branchPr`) and its review, and History's commits (the review's base..head).
 * `useReviewMode` reads each key from the PR cache; the test from its stand-ins.
 * @internal Test seam: useReviewMode.test.ts reads through it as the hook does.
 */
export const reviewKeys = {
  review: (task: Pick<Task, 'path' | 'projectId'>, mode: PrRef | null) =>
    mode ? { projectId: task.projectId, cwd: task.path, number: mode.number } : null,
  ownPr: branchPr,
  ownReview: (task: Pick<Task, 'path' | 'projectId'>, ownPr: BranchPr | null) =>
    ownPr ? { projectId: task.projectId, cwd: task.path, number: ownPr.number } : null,
  commits: (review: PrReview | null) => (review ? { base: review.base, head: review.head } : null),
};

/**
 * Review mode in the task sidebar: entering, exiting and the jumps, the
 * branch's own PR (the rail's badge and History's row) and the PR's commits for History.
 * What the mode's machine moves on its own is `reviewSurface`'s.
 */
export function useReviewMode(
  task: Pick<Task, 'id' | 'branch' | 'path' | 'projectId'>,
  ws: Pick<EditorWorkspace, 'currentView' | 'selectView' | 'revealComment' | 'layout'>,
  sidebar: ReviewModeSidebar,
): ReviewMode {
  const taskPrs = useTaskPrs(task);
  const review = usePrReview(reviewKeys.review(task, taskPrs.mode ?? null));
  const ownPr = reviewKeys.ownPr(taskPrs.relevant, useBranchPrs(task.id)?.current);
  // Reading its review fetches it once if nothing has yet: the PR badge needs its threads.
  const ownReview = usePrReview(reviewKeys.ownReview(task, ownPr));
  const prRange = useMemo(() => reviewKeys.commits(review), [review]);
  const prCommits = useRangeCommits(task.path, prRange);
  return reviewMode({ taskPrs, review, ownPr, ownReview, prCommits }, task, ws, sidebar);
}

/**
 * `useReviewMode` over what it read.
 * @internal Test seam: useReviewMode.test.ts drives review mode on the real mode store without React.
 */
export function reviewMode(
  { taskPrs, review, ownPr, ownReview, prCommits }: ReviewModeReads,
  task: Pick<Task, 'id' | 'path' | 'projectId'>,
  ws: Pick<EditorWorkspace, 'currentView' | 'selectView' | 'revealComment' | 'layout'>,
  sidebar: ReviewModeSidebar,
): ReviewMode {
  const mode = taskPrs.mode ?? null;
  const reviewing = mode !== null;
  const { projectId, path: cwd } = task;
  const { currentView, selectView } = ws;

  // ── The branch's own PR: the rail's PRs badge and History's row ──
  const ownTarget = ownPr ? { projectId, cwd, number: ownPr.number } : null;
  const ownThreads = ownReview ? unresolvedThreads(ownReview).length : 0;

  const modes = () => useReviewModes.getState();
  const enter = (pr: PrRef, on?: ReviewLanding) => modes().setMode(task.id, pr, on);
  const exit = () => modes().setMode(task.id, null);
  /** The mode's PR's view, over a commit picked in History too. */
  const showModePr = () => modes().showPr(task.id);
  const openFile = (path: string, opts?: OpenOptions) => {
    showModePr();
    sidebar.openFile(path, opts ?? { preview: true });
  };

  // The PR's files in the outline's order; a step from the file the editor shows.
  const changed = (review?.files ?? []).map((f) => f.path).sort(treeOrder);
  const stepFile = (by: 1 | -1) =>
    reviewing && changed.length > 0
      ? () => openFile(cycleStep(changed, activePath(ws.layout), by)!)
      : undefined;

  const historyPr: HistoryPr | null =
    !reviewing && ownPr
      ? {
          number: ownPr.number,
          title: ownPr.title,
          state: shownPrState(ownPr),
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
    // History: in review mode the PR's commits (base..head, read from the checkout).
    commits: review ? prCommits : null,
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
    onPickView: (to) => {
      const next = editorViewOnPick({ reviewing, to, viewKind: currentView().kind });
      if (next === 'working') selectView(WORKING_VIEW);
      else if (next === 'pr') showModePr();
    },
    handlers: {
      [REVIEW_NEXT_FILE]: stepFile(1),
      [REVIEW_PREV_FILE]: stepFile(-1),
      [REVIEW_EXIT]: reviewing ? exit : undefined,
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
        const view = viewOfScope(scope);
        // A working tree's note shows in either working view: the one shown stays.
        if (view && (view.kind === 'commit' || currentView().kind !== 'working')) selectView(view);
      }
      ws.revealComment(path, commentId, scope);
      sidebar.openEditor();
    },
  };
}
