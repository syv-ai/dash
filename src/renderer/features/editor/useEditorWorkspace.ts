import { useMemo } from 'react';
import type { DiffComment, FileChange, PrRef } from '@shared/types';
import { needsAttention } from '@shared/diffComments';
import { selectProjectHasGit, selectTaskByPath, useProjects } from '@renderer/state/projects';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import type { EditorView } from './types';
import { useEditorViewData, type EditorViewData } from './data/useEditorViewData';
import type { EditorLayout, GroupIndex } from './tabs/editorLayout';
import { commentBadge, type FileBadges, type OpenOptions } from '@renderer/features/files';
import { editorWorkspace, useWorkspace, useWorkspaceHost } from './workspace';

const NO_COMMENTS: Readonly<Record<string, DiffComment[]>> = {};
const NO_COUNTS = new Map<string, number>();
const NO_FILES: FileChange[] = [];
const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };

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
 * files and commits, the tabs and the comment badges (read through the
 * workspace's port onto the features that hold them), for the parts the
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
  const picked = useWorkspace((s) => (s.current?.key === tabsKey ? s.current.picked : WORKING));
  const revealCommentId = useWorkspace((s) =>
    s.current?.key === tabsKey ? s.current.revealCommentId : null,
  );
  const view = useMemo<EditorView>(
    () => (picked.kind === 'pr' && !!picked.live !== prLive ? { ...picked, live: prLive } : picked),
    [picked, prLive],
  );

  // What the features above the editor hold (git, comments, review), through
  // the workspace's port: the task's own only, in its own folder only.
  const host = useWorkspaceHost((h) => h);
  const gitStatus = useWorkspaceHost((h) => (activeTaskId ? (h?.gitStatus(cwd) ?? null) : null));
  const commentsByFile =
    useWorkspaceHost((h) => (activeTaskId ? h?.commentsByFile(activeTaskId) : undefined)) ??
    NO_COMMENTS;
  // The PR's review threads, in a PR's view.
  const viewReview = useWorkspaceHost((h) =>
    view.kind === 'pr' && projectId ? (h?.reviewOf(projectId, cwd, view) ?? null) : null,
  );

  // ── View-dependent git data ──
  const data = useEditorViewData(
    cwd,
    view,
    gitStatus?.files ?? NO_FILES,
    gitStatus?.headSha ?? null,
    git,
    {
      files: editorOpen || treeShown,
      commits: historyShown || editorOpen,
    },
  );

  // Your notes and comments in this view, and in a PR view its unresolved
  // threads too. Already-sent comments don't need attention.
  const badgeCounts = useMemo(() => {
    const map = new Map<string, FileBadges>();
    if (!host) return map;
    const at = (path: string) => {
      let b = map.get(path);
      if (!b) map.set(path, (b = { comments: 0, threads: 0 }));
      return b;
    };
    const scope = host.scopeOf(view);
    for (const [path, list] of Object.entries(commentsByFile)) {
      const badge = commentBadge(list.filter((c) => c.viewScope === scope && needsAttention(c)));
      if (badge) Object.assign(at(path), badge);
    }
    if (viewReview) for (const t of host.unresolved(viewReview)) at(t.path).threads++;
    return map;
  }, [host, commentsByFile, view, viewReview]);

  const commentCountByScope = useMemo(
    () => host?.countsByScope(commentsByFile) ?? NO_COUNTS,
    [host, commentsByFile],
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
