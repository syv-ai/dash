/*
 * What the view switch does to the task sidebar's states (see CLAUDE.md).
 *
 * Each view's mode, needs and first file are `sidebarViews`' table. Files
 * is one tree scoped by its "All files" switch (`filesScope`): the
 * changes (Staged / Unstaged, the commit footer) or the whole repo with them.
 * Review mode's views are each scoped to a PR; the editor shows the PR's
 * view, except a commit picked in History.
 */

import type { RelevantPrs } from '@shared/pr';
import type { HideableTab } from '@shared/sidebarTabs';
import { treeOrder } from '@renderer/features/files';
import { selectIssueKind } from '@renderer/features/issues';
import { prsTabShown, type ReviewLanding } from '@renderer/features/review';
import { selectProjectHasGit, type useProjects } from '@renderer/state/projects';
import {
  isNormalView,
  isReviewView,
  NORMAL_VIEWS,
  viewOf,
  type NormalView,
  type TabView,
  type FirstFileFacts,
  type ViewDescriptor,
  type ViewsAvailable,
} from './sidebarViews';

/** What picking a view does to the sidebar. */
export type ViewPick =
  /** Go narrow, the editor kept out of sight (on the picked view). */
  | 'narrow'
  /** Expand on the narrow view's first file (`firstListedChange` or
   *  `firstTreeFile` by Files' scope, the commit's; in review mode the PR's
   *  first, or the first open thread's at its line). */
  | 'expand'
  /** Show the picked view; while expanded, unfold a folded tree column. */
  | 'select'
  /** Nothing: a single click on the current view, or re-picking a narrow
   *  view with no first file (its `firstFile`). */
  | 'none';

/** What picking a view does: only a double click on the current one (`reselect`)
 *  changes the state, and it never collapses; another view keeps the state. */
export function pickView({
  current,
  next,
  reselect,
  expanded,
  changesOnly,
  listedChanges,
  openThread,
}: FirstFileFacts & {
  /** The current view was double-clicked (not a single click). */
  reselect: boolean;
  /** What shows now: a view, or the details (any view picked from them shows). */
  current: TabView | 'details';
  next: TabView;
  expanded: boolean;
}): ViewPick {
  if (next !== current) return 'select';
  if (!reselect) return 'none';
  if (expanded) return 'narrow';
  const expands = viewOf(next).firstFile?.({ changesOnly, listedChanges, openThread });
  return expands ? 'expand' : 'none';
}

/* The first file of a tree as it displays (see `fileTree/treeOrder`). */

function first<T>(items: readonly T[], order: (a: T, b: T) => number): T | null {
  let best: T | null = null;
  for (const item of items) if (best === null || order(item, best) < 0) best = item;
  return best;
}

/** The file Files lists first on its changes: its staged section's first, else
 *  its unstaged section's. Null with no changes. */
export function firstListedChange<F extends { path: string; staged: boolean }>(
  files: readonly F[],
): F | null {
  return first(files, (a, b) =>
    a.staged !== b.staged ? (a.staged ? -1 : 1) : treeOrder(a.path, b.path),
  );
}

/** The repo tree's first file at its shallowest level: what Files shows
 *  first on all files, its folders folded. Null for an empty repo. */
export function firstTreeFile(paths: readonly string[]): string | null {
  const depth = (p: string) => p.split('/').length;
  return first(paths, (a, b) => depth(a) - depth(b) || treeOrder(a, b));
}

/** The editor tree's first file with its folders unfolded: what a PR's
 *  changes list first. Null with no files. */
export function firstChangedTreeFile(paths: readonly string[]): string | null {
  return first(paths, treeOrder);
}

/**
 * The view to show as review mode becomes known, starts or ends (each
 * `undefined` until main has said; not yet known, the sidebar shows normal
 * mode): a task found in review mode, opened or just entered, shows Overview,
 * or the view it was entered on (`landOn`); otherwise a view the mode shown
 * has no tab for leaves for that mode's first, Overview or Files.
 */
export function sidebarViewOnMode<S extends TabView | 'details', L extends ReviewLanding = never>({
  view,
  was,
  now,
  landOn = null,
}: {
  view: S;
  was: boolean | undefined;
  now: boolean | undefined;
  /** The view review mode was just entered on, if any. */
  landOn?: L | null;
}): S | 'overview' | 'files' | L {
  if (!now) return view === 'details' || isNormalView(view) ? view : 'files';
  if (!was) return landOn ?? 'overview';
  return view === 'details' || isReviewView(view) ? view : 'overview';
}

/** What a task of `projectId`'s has views for, its branch's PRs being `relevant`. */
export function viewsAvailable(
  projects: ReturnType<typeof useProjects.getState>,
  projectId: string,
  relevant: RelevantPrs | null,
): ViewsAvailable {
  return {
    git: selectProjectHasGit(projects, projectId),
    issues: selectIssueKind(projects, projectId) !== null,
    prs: prsTabShown(relevant),
  };
}

/** Whether the task has all a view needs. */
const hasNeeds = (view: ViewDescriptor, has: ViewsAvailable): boolean =>
  view.needs.every((need) => has[need]);

/** What decides which views have a tab. */
export interface ViewsOffer {
  has: ViewsAvailable;
  /** The tabs the person hides (`hiddenTabs`); none in review mode, whose tabs are its own. */
  hidden: readonly HideableTab[];
  /** The view shown for this visit though its tab is hidden (`taskSidebar.visit`). */
  visiting: TabView | null;
}

/** Whether a view has a tab: the task has what it needs, and it isn't hidden. */
const offered = (view: ViewDescriptor, { has, hidden, visiting }: ViewsOffer): boolean =>
  hasNeeds(view, has) && (view.id === visiting || !hidden.some((tab) => tab === view.id));

/** Normal mode's views with a tab, in order. */
export function normalViews(offer: ViewsOffer): NormalView[] {
  return NORMAL_VIEWS.filter((v) => offered(v, offer)).map((v) => v.id);
}

/** The view to show once the one shown loses its tab (PRs once the branch's
 *  last PR from or into it merged or closed, a git view once the folder has
 *  no git, one the person hides): Files. Any other view stays. */
export function sidebarViewAvailable<S extends TabView | 'details'>(
  view: S,
  offer: ViewsOffer,
): S | 'files' {
  return view === 'details' || offered(viewOf(view), offer) ? view : 'files';
}

/**
 * What picking a view does to the editor's view: leaving History drops
 * the commit it showed, so the editor doesn't keep a view its list no longer
 * shows; for the PR's view in review mode, the working tree otherwise. Null:
 * the view stays.
 */
export function editorViewOnPick({
  reviewing,
  to,
  viewKind,
}: {
  reviewing: boolean;
  to: TabView;
  viewKind: 'working' | 'commit' | 'pr';
}): 'pr' | 'working' | null {
  if (to === 'history' || viewKind !== 'commit') return null;
  return reviewing ? 'pr' : 'working';
}

/**
 * What leaving review mode does to the editor's view, however it ends (✕,
 * main ending it, a jump to a note outside the PR): back to the working
 * tree from the PR's view and from a commit, which in review mode is always
 * one of the PR's (History lists those alone). Null: it stays.
 */
export function viewOnExit(viewKind: 'working' | 'commit' | 'pr'): 'working' | null {
  return viewKind === 'working' ? null : 'working';
}

/** The editor's view, as far as following review mode goes. */
type ViewOfPr =
  | { kind: 'pr'; provider: string; number: number; base: string; head: string }
  | { kind: 'working' | 'commit' };

/**
 * Whether the editor's view must follow review mode: in it, the PR's view at
 * the head its review was last loaded at (a push moves it) — a commit picked
 * in History aside; out of it, never a PR's view, and on the render it ended
 * `viewOnExit`'s rule. 'pr' re-points it at the mode's PR, 'working' returns
 * to the working tree; null: it stays.
 */
export function viewForMode({
  mode,
  ended = false,
  view,
  review,
}: {
  mode: { provider: string; number: number } | null;
  /** Review mode has just ended (it was on, now it is off). */
  ended?: boolean;
  view: ViewOfPr;
  /** The mode's PR's review as last fetched, if it has been. */
  review: { base: string; head: string } | null;
}): 'pr' | 'working' | null {
  if (!mode) return ended ? viewOnExit(view.kind) : view.kind === 'pr' ? 'working' : null;
  if (view.kind === 'commit') return null;
  if (view.kind !== 'pr') return 'pr';
  if (view.provider !== mode.provider || view.number !== mode.number) return 'pr';
  return review && (review.base !== view.base || review.head !== view.head) ? 'pr' : null;
}
