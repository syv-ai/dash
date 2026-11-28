import { useMemo } from 'react';
import type { DiffComment, FileChange, PrRef, PrReview } from '@shared/types';
import { needsAttention } from '@shared/diffComments';
import { selectProjectHasGit, selectTaskByPath, useProjects } from '@renderer/state/projects';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import type { EditorView } from './types';
import { useEditorViewData, type EditorViewData } from './data/useEditorViewData';
import type { EditorLayout, GroupIndex } from './tabs/editorLayout';
import { commentBadge, type FileBadges, type OpenOptions } from '@renderer/features/files';
import { editorWorkspace, useWorkspaces } from './workspace';

const NO_COMMENTS: Record<string, DiffComment[]> = {};
const NO_FILES: FileChange[] = [];
const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };

/**
 * The open task's comments, as the workspace reads them. The editor sits under
 * the features that own them, so its host hands them in.
 */
export interface WorkspaceComments {
  /** The comment store's comments by file, whichever task it holds. */
  byFile: Record<string, DiffComment[]>;
  /** The scope a view's comments are anchored to ('live', 'commit:<sha>', a PR's). */
  scopeOf(view: EditorView): string;
  /** How many comments need attention, per scope. */
  countsByScope(byFile: Record<string, DiffComment[]>): Map<string, number>;
}

/** The PRs' reviews, as the workspace reads them. */
export interface WorkspaceReviews {
  /** A project's PR's review as last fetched into the checkout at `cwd`, or
   *  null. The object holding this is a new one whenever any review changes. */
  of(projectId: string, cwd: string, pr: PrRef): PrReview | null;
  /** A review's threads still open: each badges its file. */
  unresolved(review: PrReview): readonly { path: string }[];
}

interface Args {
  /** The workspace: a task's id (its tabs' key too). */
  tabsKey: string;
  cwd: string;
  /** The project `cwd` belongs to; PR review calls name it. */
  projectId: string | null;
  /** The editor is open (shown or not): load its files. */
  editorOpen: boolean;
  /** The file tree is showing (Files), with or without the editor. */
  treeShown?: boolean;
  /** The commit list is showing (History), with or without the editor. */
  historyShown: boolean;
  /** A PR's view shows the live working file on its right (review mode, the
   *  checkout at the PR's head; see `reviewCheckout`). */
  prLive?: boolean;
  comments: WorkspaceComments;
  reviews: WorkspaceReviews;
}

export interface EditorWorkspace {
  tabsKey: string;
  cwd: string;
  /** `cwd` is a git project's task's worktree: git applies. */
  git: boolean;
  /** The task whose comments show here, or null. */
  activeTaskId: string | null;
  projectId: string | null;
  view: EditorView;
  /** The view picked now, ahead of the render that shows it (its live flag
   *  aside): what a second change in the same tick reads. */
  currentView(): EditorView;
  /** Show another view; a commit or PR view opens its first changed file.
   *  Tabs the new view has nothing for close (see `workspace.ts`). */
  selectView(next: EditorView): void;
  /** Show the PR's view at the head its review was last loaded at, loading
   *  it first if it isn't; resolves false (with a toast) when it couldn't be.
   *  Once `signal` aborts (what asked no longer wants it: review mode moved
   *  on while the review loaded) it shows nothing and says nothing. */
  showPr(pr: PrRef, signal?: AbortSignal): Promise<boolean>;
  data: EditorViewData;
  layout: EditorLayout;
  openFile(path: string, opts?: OpenOptions): void;
  activateTab(group: GroupIndex, path: string): void;
  closeTab(group: GroupIndex, path: string): void;
  closeTabs(group: GroupIndex, paths: string[]): void;
  /** Keep a preview tab open. */
  pinTab(group: GroupIndex, path: string): void;
  focusGroup(group: GroupIndex): void;
  /** Per-file badges for the tree: comments in this view, PR threads. */
  badgeCounts: Map<string, FileBadges>;
  /** Comments needing attention per scope ('live', 'commit:<sha>'), for History. */
  commentCountByScope: Map<string, number>;
  /** A comment to reveal once its file shows (cross-file navigation). */
  revealCommentId: string | null;
  clearRevealComment(): void;
  /** Once the view shows the comment's `scope`, open its file and reveal it
   *  as the pane hydrates. The view is the caller's to show; a view of
   *  another scope arriving first drops the reveal. */
  revealComment(path: string, commentId: string, scope: string): void;
}

/** A workspace's actions, bound to its key: the same functions for its life. */
function actionsOf(key: string) {
  const tabs = () => useEditorTabs.getState();
  return {
    selectView: (next: EditorView) => editorWorkspace.selectView(key, next),
    currentView: () => editorWorkspace.currentView(key),
    showPr: (pr: PrRef, signal?: AbortSignal) => editorWorkspace.showPr(key, pr, signal),
    revealComment: (path: string, commentId: string, scope: string) =>
      editorWorkspace.revealComment(key, path, commentId, scope),
    clearRevealComment: () => editorWorkspace.clearReveal(key),
    openFile: (path: string, opts?: OpenOptions) => tabs().open(key, path, opts),
    pinTab: (group: GroupIndex, path: string) => tabs().pin(key, group, path),
    activateTab: (group: GroupIndex, path: string) => tabs().activate(key, group, path),
    closeTab: (group: GroupIndex, path: string) => tabs().close(key, group, path),
    closeTabs: (group: GroupIndex, paths: string[]) => tabs().closeMany(key, group, paths),
    focusGroup: (group: GroupIndex) => tabs().focusGroup(key, group),
  };
}

/**
 * A task's editor workspace, as its sidebar reads it: the view and what
 * follows from it are the store's (`workspace.ts`); this adds the view's
 * files and commits, the tabs and the comment badges, for the parts the
 * sidebar lays out in two columns. Nothing here acts: it only reads.
 */
export function useEditorWorkspace({
  tabsKey,
  cwd,
  projectId,
  editorOpen,
  treeShown = false,
  historyShown,
  prLive = false,
  comments,
  reviews,
}: Args): EditorWorkspace {
  // Git belongs to a task's worktree, and the task's comments to the active
  // task's. A tab outside the worktree (A10) is plain: see EditorGroups; so is
  // a plain folder's task (no git).
  const worktreeTaskId = useProjects((s) => selectTaskByPath(s, cwd, tabsKey)?.id ?? null);
  const git = useProjects((s) => {
    const task = selectTaskByPath(s, cwd, tabsKey);
    return !!task && selectProjectHasGit(s, task.projectId);
  });
  const activeTaskId = worktreeTaskId === tabsKey ? tabsKey : null;

  const layout = useEditorTabs(selectLayout(tabsKey));
  const actions = useMemo(() => actionsOf(tabsKey), [tabsKey]);

  // ── View ── A PR's view is picked at its head and shown live or not as
  // `prLive` says.
  const picked = useWorkspaces((s) => s.byKey[tabsKey]?.picked) ?? WORKING;
  const revealCommentId = useWorkspaces((s) => s.byKey[tabsKey]?.revealCommentId ?? null);
  const view = useMemo<EditorView>(
    () => (picked.kind === 'pr' && !!picked.live !== prLive ? { ...picked, live: prLive } : picked),
    [picked, prLive],
  );

  // ── View-dependent git data ──
  const gitStatus = useWorkspaces((s) => s.gitStatus);
  const workingFiles = activeTaskId ? (gitStatus?.files ?? NO_FILES) : NO_FILES;
  const headSha = activeTaskId ? (gitStatus?.headSha ?? null) : null;
  const data = useEditorViewData(cwd, view, workingFiles, headSha, git, {
    files: editorOpen || treeShown,
    commits: historyShown || editorOpen,
  });

  // ── Comments ── Task-scoped. With no task of its own the editor shows none.
  const commentsByFile = activeTaskId ? comments.byFile : NO_COMMENTS;

  // ── The PR's review threads, in a PR's view ──
  const viewReview = useMemo(
    () => (view.kind === 'pr' && projectId ? reviews.of(projectId, cwd, view) : null),
    [reviews, view, projectId, cwd],
  );

  // Your notes and comments in this view, and in a PR view its unresolved
  // threads too. Already-sent comments don't need attention.
  const { scopeOf } = comments;
  const currentScope = useMemo(() => scopeOf(view), [scopeOf, view]);
  const { unresolved } = reviews;
  const badgeCounts = useMemo(() => {
    const map = new Map<string, FileBadges>();
    const at = (path: string) => {
      let b = map.get(path);
      if (!b) map.set(path, (b = { comments: 0, threads: 0 }));
      return b;
    };
    for (const [path, list] of Object.entries(commentsByFile)) {
      const badge = commentBadge(
        list.filter((c) => c.viewScope === currentScope && needsAttention(c)),
      );
      if (badge) Object.assign(at(path), badge);
    }
    if (view.kind === 'pr' && viewReview) {
      for (const t of unresolved(viewReview)) at(t.path).threads++;
    }
    return map;
  }, [commentsByFile, currentScope, view.kind, viewReview, unresolved]);

  const { countsByScope } = comments;
  const commentCountByScope = useMemo(
    () => countsByScope(commentsByFile),
    [countsByScope, commentsByFile],
  );

  return {
    tabsKey,
    cwd,
    git,
    activeTaskId,
    projectId,
    view,
    data,
    layout,
    badgeCounts,
    commentCountByScope,
    revealCommentId,
    ...actions,
  };
}
