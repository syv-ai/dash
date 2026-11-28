import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffComment, FileChange, GitStatus, PrRef, PrReview } from '@shared/types';
import { needsAttention } from '@shared/diffComments';
import { selectProjectHasGit, selectTaskByPath, useProjects } from '@renderer/state/projects';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import type { EditorView } from './types';
import { useEditorViewData, type EditorViewData } from './data/useEditorViewData';
import { pickFirstChangedFile } from './data/viewData';
import { readStoredView, writeStoredView } from './data/viewPersistence';
import { activePath, openPaths, type EditorLayout, type GroupIndex } from './tabs/editorLayout';
import type { OpenOptions } from '@renderer/features/files';
import { isDirty, workingUri } from './models';
import {
  absolutePath,
  isOutsideWorktree,
  commentBadge,
  type FileBadges,
} from '@renderer/features/files';
import { toast } from '@renderer/platform';
import { stateCell } from '@renderer/lib';

const NO_COMMENTS: Record<string, DiffComment[]> = {};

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
  /** Read a task's comments into the store. */
  load(taskId: string): void;
  /** Delete the comments on paths that are not among `present`. */
  prune(present: Set<string>): void;
}

/** The PRs' reviews, as the workspace reads them. */
export interface WorkspaceReviews {
  /** A project's PR's review as last fetched into the checkout at `cwd`, or
   *  null. The object holding this is a new one whenever any review changes. */
  of(projectId: string, cwd: string, pr: PrRef): PrReview | null;
  /** A review's threads still open: each badges its file. */
  unresolved(review: PrReview): readonly { path: string }[];
  /** Fetch a PR's review. */
  load(
    projectId: string,
    cwd: string,
    number: number,
  ): Promise<{ ok: true; review: PrReview } | { ok: false; error: string }>;
}

/** What the editor opens with: a file to show (or '' to restore the tabs) and
 *  the view to show it in (absent: keep the current view). */
export interface EditorTarget {
  filePath: string;
  initialView?: EditorView;
}

interface Args {
  /** The tabs' workspace: a task's id. */
  tabsKey: string;
  cwd: string;
  /** The task open in the window; its comments apply only in its own folder. */
  openTaskId: string | null;
  /** The project `cwd` belongs to; PR review calls name it. */
  projectId: string | null;
  /** The editor is open (shown or not): load its files and validate its view. */
  editorOpen: boolean;
  /** The file tree is showing (Files), with or without the editor. */
  treeShown?: boolean;
  /** The commit list is showing (History), with or without the editor. */
  historyShown: boolean;
  /** Each new target (by identity) opens its file and view. */
  target: EditorTarget | null;
  /** A PR's view shows the live working file on its right (review mode, the
   *  checkout at the PR's head; see `reviewCheckout`). */
  prLive?: boolean;
  /** The open task's git status, or null until it is read. */
  gitStatus: Pick<GitStatus, 'files' | 'headSha'> | null;
  comments: WorkspaceComments;
  reviews: WorkspaceReviews;
  /** A view that could not be shown was dropped for the working tree (a
   *  restored commit whose sha is gone): whoever decides the view may pick another. */
  onViewDropped?: () => void;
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
   *  Tabs the new view has nothing for close (see `selectView`). */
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

/** The README at the repo's root, if it has one. */
function findReadme(paths: string[]): string | null {
  return paths.find((p) => /^readme(\.(md|markdown|txt|rst))?$/i.test(p)) ?? null;
}

/**
 * The editor's state and data, apart from its layout: the view (working tree,
 * a commit, or a PR in review mode), the tabs and groups (editorTabsStore),
 * the view's files and commits, comment badges and the task's PR. The task
 * sidebar lays its parts out in two columns, and hands in what the features
 * above the editor hold: the task's git status, its comments and the PRs'
 * reviews.
 */
export function useEditorWorkspace({
  tabsKey,
  cwd,
  openTaskId,
  projectId,
  editorOpen,
  treeShown = false,
  historyShown,
  target,
  prLive = false,
  gitStatus,
  comments,
  reviews,
  onViewDropped,
}: Args): EditorWorkspace {
  // Git belongs to a task's worktree, and the task's comments to the active
  // task's. A tab outside the worktree (A10) is plain: see EditorGroups; so is
  // a plain folder's task (no git).
  const worktreeTaskId = useProjects((s) => selectTaskByPath(s, cwd, openTaskId)?.id ?? null);
  const git = useProjects((s) => {
    const task = selectTaskByPath(s, cwd, openTaskId);
    return !!task && selectProjectHasGit(s, task.projectId);
  });
  const activeTaskId = worktreeTaskId === openTaskId ? openTaskId : null;
  // What the effects and the jumps call, as of the last render.
  const sources = useRef({ comments, reviews, onViewDropped });
  sources.current = { comments, reviews, onViewDropped };

  // ── Tabs ──
  useEffect(() => {
    // A task's tabs are kept across restarts.
    useEditorTabs.getState().load(tabsKey, true);
  }, [tabsKey]);
  const layout = useEditorTabs(selectLayout(tabsKey));
  const openFile = useCallback(
    (path: string, opts?: OpenOptions) => useEditorTabs.getState().open(tabsKey, path, opts),
    [tabsKey],
  );
  const pinTab = useCallback(
    (group: GroupIndex, path: string) => useEditorTabs.getState().pin(tabsKey, group, path),
    [tabsKey],
  );
  const activateTab = useCallback(
    (group: GroupIndex, path: string) => useEditorTabs.getState().activate(tabsKey, group, path),
    [tabsKey],
  );
  const closeTab = useCallback(
    (group: GroupIndex, path: string) => useEditorTabs.getState().close(tabsKey, group, path),
    [tabsKey],
  );
  const closeTabs = useCallback(
    (group: GroupIndex, paths: string[]) =>
      useEditorTabs.getState().closeMany(tabsKey, group, paths),
    [tabsKey],
  );
  const focusGroup = useCallback(
    (group: GroupIndex) => useEditorTabs.getState().focusGroup(tabsKey, group),
    [tabsKey],
  );

  // ── View ──
  // Restores the folder's last view; an explicit target view overrides it.
  // A PR's view is picked at its head and shown live or not as `prLive` says.
  const [picked, setPicked] = useState<EditorView>(
    () => target?.initialView ?? readStoredView(cwd) ?? { kind: 'working', ref: 'HEAD' },
  );
  const [{ set: pick, current: currentView }] = useState(() => stateCell(picked, setPicked));
  // A comment to reveal once a view of its scope shows; a view of another scope ends it.
  const [revealCommentId, setRevealCommentId] = useState<string | null>(null);
  const clearRevealComment = useCallback(() => setRevealCommentId(null), []);
  const heldReveal = useRef<{ path: string; commentId: string; scope: string } | null>(null);
  const showHeldReveal = useCallback(() => {
    const held = heldReveal.current;
    heldReveal.current = null;
    if (!held || sources.current.comments.scopeOf(currentView()) !== held.scope) return;
    openFile(held.path);
    setRevealCommentId(held.commentId);
  }, [openFile, currentView]);
  const setView = useCallback(
    (next: EditorView) => {
      pick(next);
      showHeldReveal();
    },
    [pick, showHeldReveal],
  );
  const revealComment = useCallback(
    (path: string, commentId: string, scope: string) => {
      heldReveal.current = { path, commentId, scope };
      if (sources.current.comments.scopeOf(currentView()) === scope) showHeldReveal();
    },
    [showHeldReveal, currentView],
  );
  const view = useMemo<EditorView>(
    () => (picked.kind === 'pr' && !!picked.live !== prLive ? { ...picked, live: prLive } : picked),
    [picked, prLive],
  );
  useEffect(() => {
    writeStoredView(cwd, picked);
  }, [cwd, picked]);

  // Picking a view (a commit, a PR, or back to the working tree) acts once
  // that view's files have loaded: see the effect below.
  const switchedTo = useRef<EditorView | null>(null);
  const selectView = useCallback(
    (next: EditorView) => {
      switchedTo.current = next;
      setView(next);
    },
    [setView],
  );

  // ── View-dependent git data ──
  const workingFiles: FileChange[] = useMemo(
    () => (activeTaskId ? (gitStatus?.files ?? []) : []),
    [gitStatus, activeTaskId],
  );
  const headSha = activeTaskId ? (gitStatus?.headSha ?? null) : null;
  const data = useEditorViewData(cwd, view, workingFiles, headSha, git, {
    files: editorOpen || treeShown,
    commits: historyShown || editorOpen,
  });
  const { changedFiles, repoPaths, repoPathsLoading } = data;

  // Once the picked view's files are in: its tabs are the files it changes.
  // Others close, unless unsaved, or kept (not a preview) and the file is in
  // this view too. A commit or PR view then
  // opens its first changed file (as a preview), unless one of
  // its files already shows.
  const { settled } = data;
  useEffect(() => {
    // Closed, the editor loads no files: wait for it to open.
    if (switchedTo.current !== picked || !editorOpen || !settled) return;
    switchedTo.current = null;
    const changed = new Set(changedFiles.map((f) => f.path));
    const present = new Set(repoPaths);
    useEditorTabs.getState().retain(
      tabsKey,
      (path, preview) =>
        // A file outside the worktree (A10) is in no view: it stays.
        isOutsideWorktree(path) ||
        changed.has(path) ||
        isDirty(workingUri(absolutePath(cwd, path))) ||
        (!preview && present.has(path)),
    );
    if (view.kind === 'working') return;
    // Opened from a list before the view settled (Review's files): that stays
    // in front.
    const shown = activePath(selectLayout(tabsKey)(useEditorTabs.getState()));
    if (shown && changed.has(shown)) return;
    const first = pickFirstChangedFile(changedFiles);
    if (first) openFile(first, { preview: true });
  }, [view, picked, editorOpen, settled, changedFiles, repoPaths, tabsKey, cwd, openFile]);

  // ── Targets (a file clicked in the changes list, "Files", a comment) ──
  const wantReadme = useRef(false);
  useEffect(() => {
    if (!target) return;
    if (target.initialView) setView(target.initialView);
    if (target.filePath) openFile(target.filePath);
    else
      wantReadme.current = openPaths(selectLayout(tabsKey)(useEditorTabs.getState())).length === 0;
  }, [target, openFile, tabsKey, setView]);
  // Nothing open yet: the README, when the repo has one.
  useEffect(() => {
    if (!wantReadme.current || repoPathsLoading || repoPaths.length === 0) return;
    wantReadme.current = false;
    const readme = findReadme(repoPaths);
    if (readme && openPaths(layout).length === 0) openFile(readme);
  }, [repoPaths, repoPathsLoading, layout, openFile]);

  // Validate a restored commit view once the editor opens: a commit's tree
  // lists every file, so an empty listing means the sha is gone → working.
  // (A PR's view is never restored: review mode shows it afresh.)
  const validated = useRef(false);
  useEffect(() => {
    if (!editorOpen || validated.current) return;
    if (view.kind !== 'commit') {
      validated.current = true;
      return;
    }
    // Settled, not merely not loading: in the render the editor opens in,
    // the listing (skipped while closed) has not started and reads empty.
    if (!settled) return;
    validated.current = true;
    if (repoPaths.length > 0) return;
    setView({ kind: 'working', ref: 'HEAD' });
    sources.current.onViewDropped?.();
  }, [editorOpen, view, repoPaths, settled, setView]);

  // ── Comments ──
  // Task-scoped, persisted to SQLite. With no task of its own the editor
  // leaves the store alone (it is the active task's) and shows none of it.
  const commentsByFile = activeTaskId ? comments.byFile : NO_COMMENTS;
  useEffect(() => {
    if (activeTaskId) sources.current.comments.load(activeTaskId);
  }, [activeTaskId]);

  // ── The PR's review threads, in a PR's view ──
  const viewReview = useMemo(
    () => (view.kind === 'pr' && projectId ? reviews.of(projectId, cwd, view) : null),
    [reviews, view, projectId, cwd],
  );
  const showPr = useCallback(
    async ({ provider, number }: PrRef, signal?: AbortSignal): Promise<boolean> => {
      if (!projectId) return false;
      let review = sources.current.reviews.of(projectId, cwd, { provider, number });
      if (!review) {
        const loaded = await sources.current.reviews.load(projectId, cwd, number);
        if (signal?.aborted) return false;
        if (!loaded.ok) {
          toast.error(`Could not load PR #${number}: ${loaded.error}`);
          return false;
        }
        review = loaded.review;
      }
      const { base, head } = review;
      const v = currentView();
      const same =
        v.kind === 'pr' &&
        v.provider === provider &&
        v.number === number &&
        v.base === base &&
        v.head === head;
      if (!same) selectView({ kind: 'pr', provider, number, base, head });
      return true;
    },
    [projectId, cwd, selectView, currentView],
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

  // Once the working tree's files are known, hard-delete persisted comments
  // whose path no longer exists.
  useEffect(() => {
    if (!activeTaskId || repoPathsLoading || repoPaths.length === 0) return;
    sources.current.comments.prune(new Set(repoPaths));
  }, [activeTaskId, repoPaths, repoPathsLoading]);

  return {
    tabsKey,
    cwd,
    git,
    activeTaskId,
    projectId,
    view,
    currentView,
    selectView,
    showPr,
    data,
    layout,
    openFile,
    activateTab,
    closeTab,
    closeTabs,
    pinTab,
    focusGroup,
    badgeCounts,
    commentCountByScope,
    revealCommentId,
    clearRevealComment,
    revealComment,
  };
}
