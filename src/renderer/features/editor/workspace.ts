import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { caught } from '@shared/caught';
import type { FixPage } from '@shared/fixPages';
import type { DiffComment } from '@shared/diffComments';
import type { FileChange, GitStatus } from '@shared/git';
import type { PrRef, PrReview } from '@shared/pr';
import type { RepoListing } from '@shared/editor';
import { absolutePath, isOutsideWorktree, onTreeChanged } from '@renderer/features/files';
import {
  confirm,
  onSelect,
  toast,
  type Loaded,
  type Resource,
  type ResourceState,
  type StoreModule,
} from '@renderer/platform';
import { selectActiveTask, selectTaskByPath, useProjects } from '@renderer/state/projects';
import { createSignal } from './binding/signal';
import { addCloseGuard } from './closeGuard';
import { readStoredView, writeStoredView } from './data/viewPersistence';
import { commitFiles, commitFilesKey, repoListing, repoListingKey } from './data/viewResources';
import { useEditors, type EditorTarget } from './editorsStore';
import { selectLayout, useEditorTabs } from './editorTabsStore';
import {
  anyDirtyUnder,
  isDirty,
  releaseRetained,
  retain,
  subscribeDirty,
  workingUri,
} from './models';
import { park, retainedOnUnmount, unpark } from './retention';
import { activePath, activeState, openPaths, type GroupIndex } from './tabs/editorLayout';
import { WORKING_VIEW, type EditorView } from './types';

/*
 * The open task's editor workspace, outside React: the view it shows and what
 * follows from it without anyone rendering. The view picked reads back at
 * once (`currentView`): two changes in one tick (an exit, then a jump) never
 * read a stale render. Components read it through `useEditorWorkspace`.
 */

export type WorkspaceGitStatus = Pick<GitStatus, 'files' | 'headSha'>;

/** The editor's one port onto the features above it (git, comments, review);
 *  its host connects it at boot (`connectWorkspaceHost`). */
export interface WorkspaceHost {
  /** The git status of the checkout at `cwd`; null until it is read, and
   *  while the status held is another folder's. */
  gitStatus(cwd: string): WorkspaceGitStatus | null;
  /** A task's comments by file; none while the ones held are another task's. */
  commentsByFile(taskId: string): Readonly<Record<string, DiffComment[]>>;
  /** The scope a view's comments are anchored to ('live', 'commit:<sha>', a PR's). */
  scopeOf(view: EditorView): string;
  countsByScope(byFile: Readonly<Record<string, DiffComment[]>>): Map<string, number>;
  /** Delete a task's comments on paths that are not among `present`. */
  pruneComments(taskId: string, present: Set<string>): void;
  /** A project's PR's review as last fetched into the checkout at `cwd`, or null. */
  reviewOf(projectId: string, cwd: string, pr: PrRef): PrReview | null;
  loadReview(
    projectId: string,
    cwd: string,
    number: number,
  ): Promise<{ ok: true; review: PrReview } | { ok: false; error: string; link?: FixPage }>;
  /** A review's threads still open: each badges its file. */
  unresolved(review: PrReview): readonly { path: string }[];
  /** A view that could not be shown was dropped for the working tree (a
   *  restored commit whose sha is gone): whoever decides the view may pick another. */
  viewDropped(key: string): void;
  subscribe(listener: () => void): () => void;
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

/** The open task's workspace: one at a time. */
export const useWorkspace = create<{ current: Workspace | null }>(() => ({ current: null }));

const NO_FILES: readonly FileChange[] = [];
const NO_PATHS: readonly string[] = [];

/** What the workspace is waiting on; nothing here renders. A new one with
 *  each workspace opened, so it also tells one opening from the next. */
interface Pending {
  /** The view just picked: acted on once its files are in. */
  switchedTo: EditorView | null;
  /** Nothing was open when the editor opened: the README, once the paths are in. */
  wantReadme: boolean;
  /** The restored view was checked against its listing. */
  validated: boolean;
  /** The editor's groups are up: its tabs' files are held and its close is guarded. */
  held: (() => void) | null;
  prunedFor: readonly string[] | null;
  /** A comment to reveal once a view of its scope shows; a view of another scope ends it. */
  reveal: { path: string; commentId: string; scope: string } | null;
}

const idle = (): Pending => ({
  switchedTo: null,
  wantReadme: false,
  validated: false,
  held: null,
  prunedFor: null,
  reveal: null,
});

let wait = idle();
/** The host connected, as of the last change it reported: a new object each
 *  time, so the signal tells `useWorkspaceHost` to read again. */
const connected = createSignal<{ readonly host: WorkspaceHost | null }>({ host: null });
const host = (): WorkspaceHost | null => connected.get().host;

const workspace = (key: string): Workspace | null => {
  const ws = useWorkspace.getState().current;
  return ws?.key === key ? ws : null;
};
const layoutOf = (key: string) => selectLayout(key)(useEditorTabs.getState());
const editorOf = (cwd: string) => useEditors.getState().byCwd[cwd] ?? null;
const holderOf = (key: string) => `tabs:${key}`;

function patch(next: Partial<Workspace>): void {
  useWorkspace.setState(({ current }) => (current ? { current: { ...current, ...next } } : {}));
}

function setView(view: EditorView): void {
  const ws = useWorkspace.getState().current;
  if (!ws) return;
  // Staged or not, the working tree is one view to a tab.
  if (ws.picked.kind !== 'working' || view.kind !== 'working') {
    useEditorTabs.getState().followView(ws.key);
  }
  patch({ picked: view });
  writeStoredView(ws.cwd, view);
  showHeldReveal();
}

/** The reveal held for the view now picked: its file opens and its pane
 *  reveals it. Held for another scope, it is dropped. */
function showHeldReveal(): void {
  const held = wait.reveal;
  wait.reveal = null;
  const ws = useWorkspace.getState().current;
  if (!held || !ws || host()?.scopeOf(ws.picked) !== held.scope) return;
  // A preview would hide the comment.
  useEditorTabs.getState().open(ws.key, held.path, { as: 'source' });
  patch({ revealCommentId: held.commentId });
}

/** The task whose git status and comments apply in the workspace: the open
 *  task, when the folder is its worktree. */
function workspaceTaskId(ws: WorkspaceId): string | null {
  const task = selectTaskByPath(useProjects.getState(), ws.cwd, ws.key);
  return task?.id === ws.key ? ws.key : null;
}

function findReadme(paths: readonly string[]): string | null {
  return paths.find((p) => /^readme(\.(md|markdown|txt|rst))?$/i.test(p)) ?? null;
}

// ── What follows a view, once its files are in ──

/** A read's own answer is in (a failed one answers with what it had). */
const answered = (state: { status: string }) =>
  state.status === 'ready' || state.status === 'error';

/** A read as it stands; with `fetch`, one nobody has asked for is asked for
 *  now (the workspace waits on it, whoever shows it or not). */
function read<K, T extends Loaded>(
  resource: Resource<K, T>,
  key: K,
  fetch: boolean,
): ResourceState<T> {
  const state = resource.get(key);
  if (fetch && state.status === 'idle')
    void resource.ensure(key).catch((err: unknown) => caught('workspace.read', err));
  return state;
}

/** A listing's paths once its read answered; a failed one answers with what it had. */
const pathsOf = (state: ResourceState<RepoListing>): readonly string[] | null =>
  answered(state) ? (state.data?.files ?? NO_PATHS) : null;

/**
 * Bring the workspace up to what its stores now say. Idempotent: every event
 * that could let something waiting go ahead (a listing landed, the editor
 * opened, a view was picked, a target arrived, git's status came in) calls it.
 */
function reconcile(): void {
  const ws = useWorkspace.getState().current;
  if (!ws) return;
  const { key } = ws;
  const editor = editorOf(ws.cwd);
  holdTabs(ws, editor !== null);

  // Closed, the editor loads no files: what it waits on is read once it opens.
  const open = editor !== null;
  const view = ws.picked;
  const listing = read(repoListing, repoListingKey(ws.cwd, view), open);
  const paths = pathsOf(listing);
  const taskId = workspaceTaskId(ws);

  // Once the working tree's files are known, hard-delete the task's
  // persisted comments whose path no longer exists.
  const working = pathsOf(repoListing.get(repoListingKey(ws.cwd, WORKING_VIEW)));
  const port = host();
  if (taskId && port && working && working.length > 0 && wait.prunedFor !== working) {
    wait.prunedFor = working;
    port.pruneComments(taskId, new Set(working));
  }

  if (wait.wantReadme && paths && paths.length > 0) {
    wait.wantReadme = false;
    const readme = findReadme(paths);
    if (readme && openPaths(layoutOf(key)).length === 0) useEditorTabs.getState().open(key, readme);
  }

  if (!open) return;
  // The files the view changes: a commit's or PR's own read, the task's git
  // status on the working tree (the status of this folder, never the last
  // task's), none in a folder that is no task's worktree.
  const filesKey = commitFilesKey(ws.cwd, view);
  const changedState = filesKey ? read(commitFiles, filesKey, true) : null;
  const status = !filesKey && taskId ? (host()?.gitStatus(ws.cwd) ?? null) : null;
  const changedFiles: readonly FileChange[] | null = changedState
    ? answered(changedState)
      ? (changedState.data ?? NO_FILES)
      : null
    : taskId
      ? (status?.files ?? null)
      : NO_FILES;
  // Both reads came back: a failed one says nothing of the view, and may
  // pass next time, so what waits on them waits on.
  const settled =
    listing.status === 'ready' &&
    (changedState === null || changedState.status === 'ready') &&
    paths !== null &&
    changedFiles !== null;

  // Validate a restored commit view once the editor opens: a commit's tree
  // lists every file, so an empty listing means the sha is gone → working.
  // (A PR's view is never restored: review mode shows it afresh.)
  if (!wait.validated) {
    if (view.kind !== 'commit') wait.validated = true;
    else if (settled) {
      wait.validated = true;
      if (paths.length === 0) {
        setView(WORKING_VIEW);
        host()?.viewDropped(key);
        return reconcile();
      }
    }
  }

  // Once the picked view's files are in: its tabs are the files it changes.
  // Others close, unless unsaved, or kept (not a preview) and the file is in
  // this view too. A commit or PR view then opens its first changed file (as
  // a preview), unless one of its files already shows.
  if (wait.switchedTo !== view || !settled) return;
  wait.switchedTo = null;
  const changed = new Set(changedFiles.map((f) => f.path));
  const present = new Set(paths);
  useEditorTabs.getState().retain(
    key,
    (path, preview, state) =>
      // Opened from the disk since the view was picked (a link or `dashctl
      // show`, while its files were read).
      state?.onDisk ||
      // A file outside the worktree (the task's scratchpad or memory) is in
      // no view: it stays.
      isOutsideWorktree(path) ||
      changed.has(path) ||
      isDirty(workingUri(absolutePath(ws.cwd, path))) ||
      (!preview && present.has(path)),
  );
  if (view.kind === 'working') return;
  // Opened before the view settled, from a list (Review's files), a link
  // or `dashctl show`: that stays in front.
  const layout = layoutOf(key);
  const shown = activePath(layout);
  if (shown && (changed.has(shown) || activeState(layout)?.onDisk)) return;
  const first = changedFiles[0]?.path;
  if (first) useEditorTabs.getState().open(key, first, { preview: true });
}

// ── The open tabs' files, and the editor's close ──

/**
 * While the workspace's editor is open, every open tab's working file stays
 * alive, shown or not, a preview tab that is edited is kept, and closing the
 * editor asks first about unsaved edits. When the editor goes while still
 * open (its task switched away from), the unsaved files stay, until switching
 * back finds them or the editor closes; closed, none do.
 */
function holdTabs(ws: Workspace, open: boolean): void {
  const holder = holderOf(ws.key);
  const files = () => openPaths(layoutOf(ws.key)).map((p) => absolutePath(ws.cwd, p));
  if (!open) {
    wait.held?.();
    wait.held = null;
    return;
  }
  if (!wait.held) {
    unpark(holder);
    // Every way of closing the editor lives with its host; each asks here
    // first. Once the discard is agreed, a second ask in the same close passes.
    let agreed = false;
    const unguard = addCloseGuard(ws.cwd, async () => {
      // The worktree's files, and the tabs' files outside it (scratchpad, memory).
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
  layoutOf(ws.key).groups.forEach((g, i) => {
    if (g.preview && isDirty(workingUri(absolutePath(ws.cwd, g.preview)))) {
      useEditorTabs.getState().pin(ws.key, i as GroupIndex, g.preview);
    }
  });
}

// ── Targets (a file clicked in the changes list, "Files", a comment) ──

function applyTarget(key: string, target: EditorTarget): void {
  if (target.initialView) setView(target.initialView);
  if (target.filePath) useEditorTabs.getState().open(key, target.filePath, { as: target.as });
  else wait.wantReadme = openPaths(layoutOf(key)).length === 0;
}

/** The workspace goes: what it held is let go, what it waited on forgotten. */
function close(): void {
  wait.held?.();
  wait = idle();
  useWorkspace.setState({ current: null });
}

// ── The store's actions ──
// Each names the workspace it means: for any other than the open one (a
// task switched away from meanwhile) it does nothing.

export const editorWorkspace = {
  /**
   * Start (or start over) a task's workspace: its tabs as they were kept, and
   * its folder's last view unless the editor is open on a target that names
   * one. Each time its task becomes the open one.
   */
  open(id: WorkspaceId): void {
    close();
    useEditorTabs.getState().load(id.key, true);
    const target = editorOf(id.cwd)?.target;
    const picked = target?.initialView ?? readStoredView(id.cwd) ?? WORKING_VIEW;
    useWorkspace.setState({ current: { ...id, picked, revealCommentId: null } });
    writeStoredView(id.cwd, picked);
    if (target) applyTarget(id.key, target);
    reconcile();
  },

  /** The task is no longer the open one: its workspace goes, and with it
   *  its editor's groups (the unsaved files of an editor still open stay). */
  leave(key: string): void {
    if (workspace(key)) close();
  },

  /** The view picked now, whoever has rendered it or not (its live flag aside). */
  currentView(key: string): EditorView {
    return workspace(key)?.picked ?? WORKING_VIEW;
  },

  /** Show another view; a commit or PR view opens its first changed file.
   *  Tabs the new view has nothing for close, once its files are in. */
  selectView(key: string, next: EditorView): void {
    if (!workspace(key)) return;
    wait.switchedTo = next;
    setView(next);
    reconcile();
  },

  /**
   * Show the PR's view at the head its review was last loaded at, loading it
   * first if it isn't; resolves false (with a toast) when it couldn't be.
   * Once `signal` aborts (what asked no longer wants it: review mode moved on
   * while the review loaded), or the workspace that asked is gone (its task
   * left, even if opened again since), it shows nothing and says nothing.
   */
  async showPr(key: string, { provider, number }: PrRef, signal?: AbortSignal): Promise<boolean> {
    const ws = workspace(key);
    const port = host();
    if (!ws?.projectId || !port) return false;
    const opened = wait;
    let review = port.reviewOf(ws.projectId, ws.cwd, { provider, number });
    if (!review) {
      const loaded = await port.loadReview(ws.projectId, ws.cwd, number);
      if (signal?.aborted || wait !== opened) return false;
      if (!loaded.ok) {
        toast.error(`Could not load PR #${number}`, {
          description: loaded.error,
          link: loaded.link,
        });
        return false;
      }
      review = loaded.review;
    }
    const { base, head } = review;
    const v = editorWorkspace.currentView(key);
    const same =
      v.kind === 'pr' &&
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
    const ws = workspace(key);
    if (!ws) return;
    wait.reveal = { path, commentId, scope };
    if (host()?.scopeOf(ws.picked) === scope) showHeldReveal();
  },

  clearReveal(key: string): void {
    if (workspace(key)) patch({ revealCommentId: null });
  },
};

// ── The port onto the features above ──

/** Connect the editor's port onto the features above it; returns the disconnect. */
export function connectWorkspaceHost(next: WorkspaceHost): () => void {
  const changed = () => {
    connected.set({ host: next });
    reconcile();
  };
  const unsubscribe = next.subscribe(changed);
  changed();
  return () => {
    unsubscribe();
    if (host() === next) connected.set({ host: null });
  };
}

/** One read through the port (null while nothing is connected), rendering
 *  again when its answer is another. Answer with what the host holds, not a
 *  new object each time. */
export function useWorkspaceHost<T>(read: (host: WorkspaceHost | null) => T): T {
  return useSyncExternalStore(connected.subscribe, () => read(host()));
}

/**
 * The workspace's boot module: the open task's workspace, and the events
 * that let it go ahead. Browser-only (it reaches Monaco's models), so it
 * boots from `browser.ts`, after the editor's own module.
 */
export const editorWorkspaceModule: StoreModule = {
  name: 'editorWorkspace',
  after: ['projects', 'editor', 'files'],
  init({ add }) {
    const inFolder = (cwd: string) => useWorkspace.getState().current?.cwd === cwd;

    add(
      onSelect(
        useProjects,
        (s) => selectActiveTask(s)?.id ?? null,
        (id) => {
          const task = selectActiveTask(useProjects.getState());
          if (id && task) {
            editorWorkspace.open({ key: id, cwd: task.path, projectId: task.projectId });
          } else close();
        },
        { immediate: true },
      ),
    );
    // A new target opens its file and view; an editor opening or closing
    // lets what waited on it go ahead.
    add(
      useEditors.subscribe((s, prev) => {
        const ws = useWorkspace.getState().current;
        if (!ws) return;
        const target = s.byCwd[ws.cwd]?.target;
        if (target && target !== prev.byCwd[ws.cwd]?.target) applyTarget(ws.key, target);
        reconcile();
      }),
    );
    add(repoListing.watch(({ cwd }) => inFolder(cwd) && reconcile()));
    add(commitFiles.watch(({ cwd }) => inFolder(cwd) && reconcile()));
    add(
      useEditorTabs.subscribe((s, prev) => {
        if (s.layouts !== prev.layouts) reconcile();
      }),
    );
    add(subscribeDirty(reconcile));
    // The working tree's listing follows the disk (while someone watches it).
    add(
      onTreeChanged((cwd) => repoListing.invalidate((key) => key.cwd === cwd && key.hash === null)),
    );
    add(close);
  },
};
