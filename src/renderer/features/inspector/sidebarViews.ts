import {
  Bot,
  CircleDot,
  FileDiff,
  GitCommitHorizontal,
  GitPullRequestArrow,
  Layers,
  MessageSquare,
  PanelsTopLeft,
  type LucideIcon,
} from 'lucide-react';
import { CONTEXT_TAB_LABEL, HIDEABLE_TAB_LABELS } from '@shared/sidebarTabs';

/** What the task has views for: git (a plain folder has none: no History,
 *  no Issues, no PRs, Files on all files alone), its project's issues (a
 *  forge whose items a task links), and PRs from or into its branch. */
export interface ViewsAvailable {
  git: boolean;
  issues: boolean;
  prs: boolean;
}

/** What says whether a narrow view, picked again, has a first file to expand on. */
export interface FirstFileFacts {
  /** Files lists the working tree's changes alone (normal mode). */
  changesOnly: boolean;
  /** The working tree's changes, as Files lists them on its changes. */
  listedChanges: number;
  /** Review mode's Threads has an open thread on the code to open at. */
  openThread: boolean;
}

/** What is true of one of the task sidebar's tab views. */
export interface ViewDescriptor {
  id: string;
  /** Its one name: its tab's, its Go to… row's and app menu item's, and "Show <label>" in the palette. */
  label: string;
  /** Its tab where the row has no room for names. */
  icon: LucideIcon;
  mode: 'normal' | 'review' | 'both';
  /** What the task must have for normal mode to offer it; all of them. */
  needs: readonly (keyof ViewsAvailable)[];
  /** Its search boxes, each keeping its own query. */
  search: readonly string[];
  /** Whether re-picking it narrow has a first file to expand on; absent: it lists none. */
  firstFile?: (facts: FirstFileFacts) => boolean;
  /** Its command, and the letter that picks it in Go to…. */
  place: { command: string; letter: string };
  /** How it shows with the Context tab setting on; its id and command stay. */
  asContext?: ViewLook;
}

/** What a view shows as: its name, its icon and the letter that picks it in Go to…. */
export interface ViewLook {
  label: string;
  icon: LucideIcon;
  letter: string;
}

const always = () => true;

/**
 * The task sidebar's tab views (Details is the row's end button, not a tab), in the
 * order of both modes' tab rows and of the palette's commands. A new view takes:
 * - its entry here, a normal-mode view's name and that it can be hidden in
 *   `HIDEABLE_TABS` (`@shared/sidebarTabs`);
 * - its content: a normal-mode view's in `RightInspector`'s content record (the
 *   build fails until it is there); a review-mode view's in `features/review`'s
 *   `ReviewView`, typed by `ReviewLanding`;
 * - only if it has them, a count on its tab (`RightInspector`'s `counts`), or a new
 *   kind of need: a key on `ViewsAvailable` and its fact in `sidebarState`'s
 *   `viewsAvailable`;
 * - the words about it: `docs/keyboard.md`'s Go to… places, and the tests that list
 *   the menu's and Go to…'s rows.
 */
const TABLE = [
  {
    id: 'overview',
    label: 'Overview',
    icon: PanelsTopLeft,
    mode: 'review',
    needs: [],
    search: [],
    firstFile: always,
    place: { command: 'view.overview', letter: 'o' },
  },
  {
    id: 'files',
    label: 'Files',
    icon: FileDiff,
    mode: 'both',
    needs: [],
    search: ['files'],
    firstFile: ({ changesOnly, listedChanges }) => !(changesOnly && listedChanges === 0),
    place: { command: 'view.files', letter: 'f' },
  },
  {
    id: 'threads',
    label: 'Threads',
    icon: MessageSquare,
    mode: 'review',
    needs: [],
    search: [],
    firstFile: ({ openThread }) => openThread,
    place: { command: 'view.threads', letter: 'r' },
  },
  {
    id: 'history',
    label: HIDEABLE_TAB_LABELS.history,
    icon: GitCommitHorizontal,
    mode: 'both',
    needs: ['git'],
    search: ['history'],
    firstFile: always,
    place: { command: 'view.history', letter: 'h' },
  },
  {
    id: 'agent',
    label: HIDEABLE_TAB_LABELS.agent,
    icon: Bot,
    // Not in review mode: the PR is the subject there, not the session.
    mode: 'normal',
    needs: [],
    search: ['scratchpad', 'memory'],
    place: { command: 'view.agent', letter: 'a' },
    asContext: { label: CONTEXT_TAB_LABEL, icon: Layers, letter: 'x' },
  },
  {
    id: 'issues',
    label: HIDEABLE_TAB_LABELS.issues,
    icon: CircleDot,
    mode: 'normal',
    needs: ['git', 'issues'],
    search: ['issues'],
    place: { command: 'view.issues', letter: 'i' },
  },
  {
    id: 'prs',
    label: HIDEABLE_TAB_LABELS.prs,
    icon: GitPullRequestArrow,
    mode: 'normal',
    needs: ['git', 'prs'],
    search: ['prs'],
    place: { command: 'view.prs', letter: 'p' },
  },
] as const satisfies readonly ViewDescriptor[];

type Entry = (typeof TABLE)[number];
/** The view switch's views. */
export type TabView = Entry['id'];
/** The views normal mode can show. */
export type NormalView = Extract<Entry, { mode: 'normal' | 'both' }>['id'];
/** The views review mode can show. */
export type ReviewModeView = Extract<Entry, { mode: 'review' | 'both' }>['id'];
/** The search boxes, each keeping its own query. */
export type SearchScope = Entry['search'][number];
/** What the sidebar's list shows: a view, or the task's details (an icon
 *  toggle at the view row's end, read least often). */
export type SidebarView = TabView | 'details';

/** A tab view's descriptor, its id one of the table's. */
export interface SidebarViewEntry extends ViewDescriptor {
  id: TabView;
}

/** Every tab view, in order. */
export const SIDEBAR_VIEWS: readonly SidebarViewEntry[] = TABLE;

// Total: TabView is the table's ids, so every id has its entry.
const BY_ID = Object.fromEntries(SIDEBAR_VIEWS.map((v) => [v.id, v])) as Record<
  TabView,
  SidebarViewEntry
>;

/** A tab view's descriptor. */
export function viewOf(id: TabView): SidebarViewEntry {
  return BY_ID[id];
}

/** What the view shows as, by the Context tab setting. */
export function lookOf(id: TabView, contextTab: boolean): ViewLook {
  const { label, icon, place, asContext } = viewOf(id);
  return (contextTab && asContext) || { label, icon, letter: place.letter };
}

/** Normal mode's views, in its tab row's order, before their needs are met. */
export const NORMAL_VIEWS: readonly (SidebarViewEntry & { id: NormalView })[] = TABLE.filter(
  (v): v is Extract<Entry, { mode: 'normal' | 'both' }> => v.mode !== 'review',
);

/** Review mode's views, in its tab row's order. */
export const REVIEW_VIEWS: readonly ReviewModeView[] = TABLE.filter(
  (v): v is Extract<Entry, { mode: 'review' | 'both' }> => v.mode !== 'normal',
).map((v) => v.id);

/** Whether review mode shows the view (Details is no view of its). */
export function isReviewView(view: SidebarView): view is ReviewModeView {
  return view !== 'details' && viewOf(view).mode !== 'normal';
}

/** Whether normal mode shows the view (Details is no view of its). */
export function isNormalView(view: SidebarView): view is NormalView {
  return view !== 'details' && viewOf(view).mode !== 'review';
}

/** Every view's search boxes. */
export const SEARCH_SCOPES: readonly SearchScope[] = TABLE.flatMap((v) => v.search);
