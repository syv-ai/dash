import { useEffect, useMemo, useRef } from 'react';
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

/** Show `next`, and have `shown` (what shows as of the last render) say so before the next one. */
function selectIn(
  shown: { view: EditorView; selectView: (next: EditorView) => void },
  next: EditorView,
): void {
  shown.view = next;
  shown.selectView(next);
}

/** What review mode needs of the task sidebar it runs in. */
export interface ReviewModeSidebar {
  /** The view the sidebar shows. */
  segment: CodeSegment | 'details';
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
  /** The editor dropped a view it could not show for the working tree (a
   *  restored commit that is gone): in review mode, the PR's view instead. */
  viewDropped: () => void;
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
  ws: Pick<EditorWorkspace, 'view' | 'selectView' | 'showPr' | 'revealComment'>,
  sidebar: ReviewModeSidebar,
): ReviewMode {
  const taskPrs = useTaskPrs(task);
  const mode = taskPrs.mode ?? null;
  const reviewing = mode !== null;
  const { projectId, path: cwd } = task;
  const review = usePrReview(mode ? { projectId, cwd, number: mode.number } : null);
  const { view, selectView, showPr } = ws;
  const { segment, showSegment } = sidebar;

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
  // the mode leaves them for Files.
  //
  // What shows now is the last render's, plus what was asked for since: two
  // changes in one tick (an exit, then a jump) must not read the same render.
  const latest = useRef({ view, segment, selectView, showPr, showSegment });
  latest.current = { view, segment, selectView, showPr, showSegment };
  const select = (next: EditorView) => selectIn(latest.current, next);
  const showView = (next: 'pr' | 'working' | null) => {
    if (next === 'working') select(WORKING);
    else if (next === 'pr' && mode) void showPr(mode);
  };
  useEffect(
    () =>
      useReviewModes.getState().attach(task.id, {
        showPr: (pr, at, signal) => {
          const now = latest.current;
          if (viewForMode({ mode: pr, view: now.view, review: at }) !== 'pr') return;
          // The view it is on its way to: the range is the editor's to find.
          now.view = { kind: 'pr', ...pr, base: at?.base ?? '', head: at?.head ?? '' };
          void now.showPr(pr, signal);
        },
        showWorking: (ended) => {
          const { view: shown } = latest.current;
          if (viewForMode({ mode: null, ended, view: shown, review: null }) === 'working') {
            selectIn(latest.current, WORKING);
          }
        },
        showSegment: (on, landOn) => {
          const now = latest.current;
          const next =
            landOn ??
            segmentOnMode({ segment: now.segment, was: on === 'exit', now: on === 'enter' });
          if (next === now.segment || next === 'details') return;
          now.segment = next;
          now.showSegment(next);
        },
      }),
    [task.id],
  );

  const enter = (pr: PrRef, on?: ReviewLanding) =>
    useReviewModes.getState().setMode(task.id, pr, on);
  const exit = () => useReviewModes.getState().setMode(task.id, null);
  const openFile = (path: string, opts?: OpenOptions) => {
    if (mode && view.kind !== 'pr') void showPr(mode);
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
        if (view.kind !== 'pr') void showPr(mode);
        openFileAt(thread.path, threadRange(thread));
        return true;
      }
      const path = firstChangedTreeFile(review?.files.map((f) => f.path) ?? []);
      if (path) openFile(path);
      else sidebar.openEditor();
      return true;
    },
    onSegment: (to) => showView(viewOnSegment({ reviewing, to, viewKind: view.kind })),
    navigate: (scope, path, commentId) => {
      // A PR's note shows in review mode for that PR, and review mode shows
      // its PR only: a note written elsewhere (the working tree, a commit)
      // is shown outside it, the exit moving the editor first.
      const pr = parsePrScope(scope);
      if (pr) {
        if (!mode || mode.provider !== pr.provider || mode.number !== pr.number) enter(pr);
        else if (view.kind !== 'pr') void showPr(mode);
      } else {
        if (mode) exit();
        if (scope.startsWith('commit:')) select({ kind: 'commit', hash: scope.slice(7) });
        else if (!mode && view.kind !== 'working') select(WORKING);
      }
      ws.revealComment(path, commentId);
      sidebar.openEditor();
    },
    viewDropped: () => {
      latest.current.view = WORKING;
      useReviewModes.getState().reconcile(task.id);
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
