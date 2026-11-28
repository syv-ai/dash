import { create } from 'zustand';
import type { FileChange, GitStatus, PrRef, PrReview } from '@shared/types';
import { absolutePath, isOutsideWorktree } from '@renderer/features/files';
import { bus, confirm, onSelect, toast, type StoreModule } from '@renderer/platform';
import { selectActiveTask, selectTaskByPath, useProjects } from '@renderer/state/projects';
import { addCloseGuard } from './closeGuard';
import { pickFirstChangedFile } from './data/viewData';
import { readStoredView, writeStoredView } from './data/viewPersistence';
import { commitFiles, commitFilesKey, repoListing, repoListingKey } from './data/viewResources';
import { useEditors, type DiffFileTarget } from './editorsStore';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import { installLsp } from './lsp';
import {
  anyDirtyUnder,
  isDirty,
  releaseRetained,
  retain,
  subscribeDirty,
  workingUri,
} from './models';
import { park, retainedOnUnmount, unpark } from './retention';
import { activePath, openPaths, type GroupIndex } from './tabs/editorLayout';
import type { EditorView } from './types';

/*
 * The editor's workspaces, outside React: per task, the view it shows (the
 * working tree, a commit, a PR in review mode) and what follows from it
 * without anyone rendering. Once a picked view's files are in, the tabs it
 * has nothing for close and its first changed file opens; a new target opens
 * its file; a restored commit that is gone falls back to the working tree;
 * a comment's reveal waits for a view of its scope; the open tabs' files
 * stay alive, and closing the editor asks about unsaved edits. The view
 * picked reads back at once (`currentView`): two changes in one tick (an
 * exit, then a jump) never read a stale render. Components read it through
 * `useEditorWorkspace`.
 */

/** What the workspace asks of the features above the editor. Its host
 *  connects them at boot (`connectWorkspaceHost`). */
export interface WorkspaceHost {
  /** A project's PR's review as last fetched into the checkout at `cwd`, or null. */
  reviewOf(projectId: string, cwd: string, pr: PrRef): PrReview | null;
  /** Fetch a PR's review. */
  loadReview(
    projectId: string,
    cwd: string,
    number: number,
  ): Promise<{ ok: true; review: PrReview } | { ok: false; error: string }>;
  /** The scope a view's comments are anchored to ('live', 'commit:<sha>', a PR's). */
  scopeOf(view: EditorView): string;
  /** Delete a task's comments on paths that are not among `present`. */
  pruneComments(taskId: string, present: Set<string>): void;
  /** A view that could not be shown was dropped for the working tree (a
   *  restored commit whose sha is gone): whoever decides the view may pick another. */
  viewDropped(key: string): void;
}

/** A workspace: a task, by its id, in its folder. */
export interface WorkspaceId {
  key: string;
  cwd: string;
  projectId: string | null;
}

export interface Workspace extends WorkspaceId {
  /** The view picked (a PR's without `live`: the pane's host says whether it is). */
  picked: EditorView;
  /** A comment to reveal once its file's pane hydrates (cross-file navigation). */
  revealCommentId: string | null;
}

export type WorkspaceGitStatus = Pick<GitStatus, 'files' | 'headSha'>;

interface WorkspacesState {
  byKey: Record<string, Workspace>;
  /** The open task's git status, or null until it is read. */
  gitStatus: WorkspaceGitStatus | null;
}

export const useWorkspaces = create<WorkspacesState>(() => ({ byKey: {}, gitStatus: null }));

const WORKING: EditorView = { kind: 'working', ref: 'HEAD' };
const NO_FILES: readonly FileChange[] = [];
const NO_PATHS: readonly string[] = [];

/** What a workspace is waiting on; nothing here renders. */
interface Pending {
  /** The view just picked: acted on once its files are in. */
  switchedTo: EditorView | null;
  /** Nothing was open when the editor opened: the README, once the paths are in. */
  wantReadme: boolean;
  /** The restored view was checked against its listing. */
  validated: boolean;
  /** The editor's groups are up: its tabs' files are held and its close is guarded. */
  held: (() => void) | null;
  /** The paths the task's comments were last pruned against. */
  prunedFor: readonly string[] | null;
  /** A comment to reveal once a view of its scope shows; a view of another scope ends it. */
  reveal: { path: string; commentId: string; scope: string } | null;
}

const pending = new Map<string, Pending>();
let host: WorkspaceHost | null = null;

const workspace = (key: string): Workspace | undefined => useWorkspaces.getState().byKey[key];
const layoutOf = (key: string) => selectLayout(key)(useEditorTabs.getState());
const editorOf = (cwd: string) => useEditors.getState().byCwd[cwd] ?? null;
const holderOf = (key: string) => `tabs:${key}`;

function waiting(key: string): Pending {
  let p = pending.get(key);
  if (!p) {
    p = {
      switchedTo: null,
      wantReadme: false,
      validated: false,
      held: null,
      prunedFor: null,
      reveal: null,
    };
    pending.set(key, p);
  }
  return p;
}

function patch(key: string, next: Partial<Workspace>): void {
  useWorkspaces.setState((s) => {
    const ws = s.byKey[key];
    return ws ? { byKey: { ...s.byKey, [key]: { ...ws, ...next } } } : s;
  });
}

function setView(key: string, view: EditorView): void {
  const ws = workspace(key);
  if (!ws) return;
  patch(key, { picked: view });
  writeStoredView(ws.cwd, view);
  showHeldReveal(key);
}

/** The reveal held for the view now picked: its file opens and its pane
 *  reveals it. Held for another scope, it is dropped. */
function showHeldReveal(key: string): void {
  const wait = waiting(key);
  const held = wait.reveal;
  wait.reveal = null;
  const view = workspace(key)?.picked;
  if (!held || !view || host?.scopeOf(view) !== held.scope) return;
  useEditorTabs.getState().open(key, held.path);
  patch(key, { revealCommentId: held.commentId });
}

/** The task whose git status and comments apply in the workspace: the open
 *  task, when the folder is its worktree. */
export function workspaceTaskId(ws: WorkspaceId): string | null {
  const task = selectTaskByPath(useProjects.getState(), ws.cwd, ws.key);
  return task?.id === ws.key ? ws.key : null;
}

/** The README at the repo's root, if it has one. */
function findReadme(paths: readonly string[]): string | null {
  return paths.find((p) => /^readme(\.(md|markdown|txt|rst))?$/i.test(p)) ?? null;
}

// ── What follows a view, once its files are in ──

/** A read's own answer is in (a failed one answers with what it had). */
const answered = (state: { status: string }) =>
  state.status === 'ready' || state.status === 'error';

/** The paths of the tree `view` lists, or null until they are read. */
function listedPaths(cwd: string, view: EditorView): readonly string[] | null {
  const state = repoListing.get(repoListingKey(cwd, view));
  return answered(state) ? (state.data?.files ?? NO_PATHS) : null;
}

/**
 * Bring a workspace up to what its stores now say. Idempotent: every event
 * that could let something waiting go ahead (a listing landed, the editor
 * opened, a view was picked, a target arrived) calls it.
 */
function reconcile(key: string): void {
  const ws = workspace(key);
  if (!ws) return;
  const wait = waiting(key);
  const editor = editorOf(ws.cwd);
  holdTabs(ws, editor !== null);

  const view = ws.picked;
  const paths = listedPaths(ws.cwd, view);
  const taskId = workspaceTaskId(ws);

  // Once the working tree's files are known, hard-delete the task's
  // persisted comments whose path no longer exists.
  const working = listedPaths(ws.cwd, WORKING);
  if (taskId && host && working && working.length > 0 && wait.prunedFor !== working) {
    wait.prunedFor = working;
    host.pruneComments(taskId, new Set(working));
  }

  // Nothing open yet: the README, when the repo has one.
  if (wait.wantReadme && paths && paths.length > 0) {
    wait.wantReadme = false;
    const readme = findReadme(paths);
    if (readme && openPaths(layoutOf(key)).length === 0) useEditorTabs.getState().open(key, readme);
  }

  // Closed, the editor loads no files: the rest waits for it to open.
  if (!editor) return;
  const filesKey = commitFilesKey(ws.cwd, view);
  const changedState = filesKey ? commitFiles.get(filesKey) : null;
  const settled = paths !== null && (!changedState || answered(changedState));

  // Validate a restored commit view once the editor opens: a commit's tree
  // lists every file, so an empty listing means the sha is gone → working.
  // (A PR's view is never restored: review mode shows it afresh.)
  if (!wait.validated) {
    if (view.kind !== 'commit') wait.validated = true;
    else if (settled) {
      wait.validated = true;
      if (paths.length === 0) {
        setView(key, WORKING);
        host?.viewDropped(key);
        return reconcile(key);
      }
    }
  }

  // Once the picked view's files are in: its tabs are the files it changes.
  // Others close, unless unsaved, or kept (not a preview) and the file is in
  // this view too. A commit or PR view then opens its first changed file (as
  // a preview), unless one of its files already shows.
  if (wait.switchedTo !== view || !settled) return;
  wait.switchedTo = null;
  const changedFiles = changedState
    ? (changedState.data ?? NO_FILES)
    : view.kind === 'working' && taskId
      ? (useWorkspaces.getState().gitStatus?.files ?? NO_FILES)
      : NO_FILES;
  const changed = new Set(changedFiles.map((f) => f.path));
  const present = new Set(paths);
  useEditorTabs.getState().retain(
    key,
    (path, preview) =>
      // A file outside the worktree (A10) is in no view: it stays.
      isOutsideWorktree(path) ||
      changed.has(path) ||
      isDirty(workingUri(absolutePath(ws.cwd, path))) ||
      (!preview && present.has(path)),
  );
  if (view.kind === 'working') return;
  // Opened from a list before the view settled (Review's files): that stays
  // in front.
  const shown = activePath(layoutOf(key));
  if (shown && changed.has(shown)) return;
  const first = pickFirstChangedFile([...changedFiles]);
  if (first) useEditorTabs.getState().open(key, first, { preview: true });
}

// ── The open tabs' files, and the editor's close ──

/**
 * While a workspace's editor is open, every open tab's working file stays
 * alive, shown or not, a preview tab that is edited is kept, and closing the
 * editor asks first about unsaved edits. When the editor goes while still
 * open (its task switched away from), the unsaved files stay, until switching
 * back finds them or the editor closes; closed, none do.
 */
function holdTabs(ws: Workspace, open: boolean): void {
  const wait = waiting(ws.key);
  const holder = holderOf(ws.key);
  const files = () => openPaths(layoutOf(ws.key)).map((p) => absolutePath(ws.cwd, p));
  if (!open) {
    wait.held?.();
    wait.held = null;
    return;
  }
  if (!wait.held) {
    // Code intelligence starts with the first editor (once per window).
    installLsp();
    unpark(holder);
    // Every way of closing the editor lives with its host; each asks here
    // first. Once the discard is agreed, a second ask in the same close passes.
    let agreed = false;
    const unguard = addCloseGuard(ws.cwd, async () => {
      // The worktree's files, and the tabs' files outside it (A10).
      const outside = openPaths(layoutOf(ws.key)).filter(
        (p) => isOutsideWorktree(p) && isDirty(workingUri(p)),
      );
      if (agreed || (!anyDirtyUnder(ws.cwd) && outside.length === 0)) return true;
      agreed = await confirm({
        message: 'Discard unsaved changes?',
        confirmLabel: 'Discard',
        destructive: true,
      });
      return agreed;
    });
    wait.held = () => {
      unguard();
      const closed = !editorOf(ws.cwd);
      const kept = retainedOnUnmount(files(), closed, (f) => isDirty(workingUri(f)));
      retain(holder, kept);
      if (kept.length > 0) park(holder, ws.cwd, releaseRetained);
    };
  }
  retain(holder, files());
  // Editing a preview tab keeps it.
  layoutOf(ws.key).groups.forEach((g, i) => {
    if (g.preview && isDirty(workingUri(absolutePath(ws.cwd, g.preview)))) {
      useEditorTabs.getState().pin(ws.key, i as GroupIndex, g.preview);
    }
  });
}

// ── Targets (a file clicked in the changes list, "Files", a comment) ──

function applyTarget(key: string, target: DiffFileTarget): void {
  if (target.initialView) setView(key, target.initialView);
  if (target.filePath) useEditorTabs.getState().open(key, target.filePath);
  else waiting(key).wantReadme = openPaths(layoutOf(key)).length === 0;
}

// ── The store's actions ──

export const editorWorkspace = {
  /**
   * Start (or start over) a task's workspace: its tabs as they were kept, and
   * its folder's last view unless the editor is open on a target that names
   * one. Each time its task becomes the open one.
   */
  open(id: WorkspaceId): void {
    pending.get(id.key)?.held?.();
    pending.delete(id.key);
    // A task's tabs are kept across restarts.
    useEditorTabs.getState().load(id.key, true);
    const target = editorOf(id.cwd)?.target;
    const picked = target?.initialView ?? readStoredView(id.cwd) ?? WORKING;
    useWorkspaces.setState((s) => ({
      byKey: { ...s.byKey, [id.key]: { ...id, picked, revealCommentId: null } },
    }));
    writeStoredView(id.cwd, picked);
    if (target) applyTarget(id.key, target);
    reconcile(id.key);
  },

  /** The task is no longer the open one: its workspace goes, and with it
   *  its editor's groups (the unsaved files of an editor still open stay). */
  leave(key: string): void {
    pending.get(key)?.held?.();
    pending.delete(key);
    useWorkspaces.setState((s) => {
      const byKey = { ...s.byKey };
      delete byKey[key];
      return { byKey };
    });
  },

  /** Show another view; a commit or PR view opens its first changed file.
   *  Tabs the new view has nothing for close, once its files are in. */
  selectView(key: string, next: EditorView): void {
    waiting(key).switchedTo = next;
    setView(key, next);
    reconcile(key);
  },

  /** The view picked now, whoever has rendered it or not (its live flag aside). */
  currentView(key: string): EditorView {
    return workspace(key)?.picked ?? WORKING;
  },

  /**
   * Show the PR's view at the head its review was last loaded at, loading it
   * first if it isn't; resolves false (with a toast) when it couldn't be.
   * Once `signal` aborts (what asked no longer wants it: review mode moved on
   * while the review loaded) it shows nothing and says nothing.
   */
  async showPr(key: string, { provider, number }: PrRef, signal?: AbortSignal): Promise<boolean> {
    const ws = workspace(key);
    if (!ws?.projectId || !host) return false;
    let review = host.reviewOf(ws.projectId, ws.cwd, { provider, number });
    if (!review) {
      const loaded = await host.loadReview(ws.projectId, ws.cwd, number);
      if (signal?.aborted) return false;
      if (!loaded.ok) {
        toast.error(`Could not load PR #${number}: ${loaded.error}`);
        return false;
      }
      review = loaded.review;
    }
    const { base, head } = review;
    const v = workspace(key)?.picked;
    const same =
      v?.kind === 'pr' &&
      v.provider === provider &&
      v.number === number &&
      v.base === base &&
      v.head === head;
    if (!same) editorWorkspace.selectView(key, { kind: 'pr', provider, number, base, head });
    return true;
  },

  /**
   * Once the view shows the comment's `scope`, open its file and reveal it
   * as the pane hydrates. The view is the caller's to show; a view of
   * another scope arriving first drops the reveal.
   */
  revealComment(key: string, path: string, commentId: string, scope: string): void {
    const view = workspace(key)?.picked;
    if (!view) return;
    waiting(key).reveal = { path, commentId, scope };
    if (host?.scopeOf(view) === scope) showHeldReveal(key);
  },

  clearReveal(key: string): void {
    patch(key, { revealCommentId: null });
  },

  /** The open task's git status, as the feature above reads it. */
  setGitStatus(gitStatus: WorkspaceGitStatus | null): void {
    useWorkspaces.setState({ gitStatus });
  },
};

/** Hand the workspace what it asks of the features above the editor; returns the disconnect. */
export function connectWorkspaceHost(next: WorkspaceHost): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

/**
 * The workspaces' boot module: the open task's workspace, and the events that
 * let one go ahead. Browser-only (it reaches Monaco's models), so it boots
 * from `browser.ts`, after the editor's own module.
 */
export const editorWorkspaceModule: StoreModule = {
  name: 'editorWorkspace',
  after: ['projects', 'editor'],
  init({ add }) {
    const all = () => Object.keys(useWorkspaces.getState().byKey);
    const inFolder = (cwd: string) => all().filter((key) => workspace(key)?.cwd === cwd);

    add(
      onSelect(
        useProjects,
        (s) => selectActiveTask(s)?.id ?? null,
        (id, prev) => {
          if (prev) editorWorkspace.leave(prev);
          const task = selectActiveTask(useProjects.getState());
          if (id && task) {
            editorWorkspace.open({ key: id, cwd: task.path, projectId: task.projectId });
          }
        },
        { immediate: true },
      ),
    );
    // A new target opens its file and view; an editor opening or closing
    // lets what waited on it go ahead.
    add(
      useEditors.subscribe((s, prev) => {
        for (const key of all()) {
          const cwd = workspace(key)!.cwd;
          const target = s.byCwd[cwd]?.target;
          if (target && target !== prev.byCwd[cwd]?.target) applyTarget(key, target);
          reconcile(key);
        }
      }),
    );
    add(repoListing.watch(({ cwd }) => inFolder(cwd).forEach(reconcile)));
    add(commitFiles.watch(({ cwd }) => inFolder(cwd).forEach(reconcile)));
    // The tabs changed, or a file went dirty: what is held follows.
    add(
      useEditorTabs.subscribe((s, prev) => {
        if (s.layouts !== prev.layouts) all().forEach(reconcile);
      }),
    );
    add(subscribeDirty(() => all().forEach(reconcile)));
    // The working tree's listing follows the disk (while someone watches it).
    add(
      bus.on('editor:treeChanged', ({ cwd }) =>
        repoListing.invalidate((key) => key.cwd === cwd && key.hash === null),
      ),
    );
    add(() => {
      all().forEach(editorWorkspace.leave);
      useWorkspaces.setState({ gitStatus: null });
    });
  },
};
