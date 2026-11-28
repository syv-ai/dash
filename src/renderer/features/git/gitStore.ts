import { create } from 'zustand';
import type { GitStatus, Project, Task } from '@shared/types';
import { useProjects, selectActiveTask, selectProjectHasGit } from '@renderer/state/projects';
import { bus, clock, ipc } from '@renderer/platform';

const GIT_POLL_INTERVAL = 5000;

type Updater<T> = T | ((prev: T) => T);
const apply = <T>(v: Updater<T>, prev: T): T =>
  typeof v === 'function' ? (v as (p: T) => T)(prev) : v;

const activeTask = (): Task | null => selectActiveTask(useProjects.getState());

/** The branch checked out at `cwd` (null: detached), or undefined when it can't be read. */
async function currentBranch(cwd: string): Promise<string | null | undefined> {
  try {
    const resp = await ipc().gitCurrentBranch(cwd);
    return resp.success ? (resp.data ?? null) : undefined;
  } catch {
    return undefined;
  }
}

export interface GitState {
  gitStatus: GitStatus | null;
  /** The folder `gitStatus` was read from: right after a task switch it is
   *  still the previous task's until the new one's read lands. */
  gitStatusCwd: string | null;
  gitLoading: boolean;
  /**
   * Each task's checked-out branch as last read (null: detached HEAD). Unlike
   * `task.branch`, the branch Dash created it on, this follows a session that
   * switched branches. Read it through useTaskBranch.
   */
  branchByTask: Record<string, string | null>;
  showCommitGraph: boolean;
  /** When set, the commit-graph modal selects + scrolls to this commit on open
   *  (e.g. opened from the diff editor's blame card). Cleared on close. */
  commitGraphFocusHash: string | null;
}

export interface GitActions {
  setShowCommitGraph: (v: Updater<boolean>) => void;
  /** Open the commit-graph modal scrolled to a specific commit. */
  openCommitGraphAtCommit: (hash: string) => void;
  setCommitGraphFocusHash: (hash: string | null) => void;
  /** Read `cwd`'s status; a reply that lands once `cwd` is no longer the active task's is dropped. */
  refreshGitStatus: (cwd: string) => Promise<void>;
  // Mutating ops — resolve the active task themselves, then refresh its status.
  stageFiles: (filePaths: string[]) => Promise<void>;
  unstageFiles: (filePaths: string[]) => Promise<void>;
  stageAll: () => Promise<void>;
  unstageAll: () => Promise<void>;
  discardFiles: (filePaths: string[]) => Promise<void>;
  addToGitignore: (filePath: string) => Promise<void>;
  commit: (message: string, options?: { allowEmpty?: boolean }) => Promise<void>;
  push: () => Promise<void>;
  // Live wiring — driven by App's thin effects on active-task/project change.
  watchActiveTask: (task: Task | null) => void;
  stopWatch: () => void;
  /** Read the branch checked out in a task's folder into `branchByTask`; a failed read keeps the last. */
  readBranch: (taskId: string, cwd: string) => Promise<void>;
}

export type GitStore = GitState & GitActions;

/** Whether two statuses hold the same branch, HEAD, counts and file changes, in order. */
export function sameGitStatus(a: GitStatus, b: GitStatus): boolean {
  if (
    a.branch !== b.branch ||
    a.headSha !== b.headSha ||
    a.hasUpstream !== b.hasUpstream ||
    a.ahead !== b.ahead ||
    a.behind !== b.behind ||
    a.files.length !== b.files.length
  ) {
    return false;
  }
  return a.files.every((f, i) => {
    const g = b.files[i]!;
    return (
      f.path === g.path &&
      f.status === g.status &&
      f.staged === g.staged &&
      f.additions === g.additions &&
      f.deletions === g.deletions &&
      f.oldPath === g.oldPath
    );
  });
}

/**
 * Whether HEAD stands somewhere else for the task's PRs: another branch or
 * commit (made, amended, reset, pulled), or the upstream moved (ahead /
 * behind). A PR may have opened, been pushed to or merged since, so its
 * lookup is stale.
 */
export function headMoved(a: GitStatus, b: GitStatus): boolean {
  return (
    a.branch !== b.branch ||
    a.headSha !== b.headSha ||
    a.hasUpstream !== b.hasUpstream ||
    a.ahead !== b.ahead ||
    a.behind !== b.behind
  );
}

// Non-reactive singleton resource (only ever one active task watched).
let watchTeardown: (() => void) | null = null;

export const useGit = create<GitStore>((set, get) => ({
  gitStatus: null,
  gitStatusCwd: null,
  gitLoading: false,
  branchByTask: {},
  showCommitGraph: false,
  commitGraphFocusHash: null,

  setShowCommitGraph: (v) => set((s) => ({ showCommitGraph: apply(v, s.showCommitGraph) })),
  openCommitGraphAtCommit: (hash) => set({ commitGraphFocusHash: hash, showCommitGraph: true }),
  setCommitGraphFocusHash: (hash) => set({ commitGraphFocusHash: hash }),

  refreshGitStatus: async (cwd) => {
    // Only the first load shows "Loading..."; background polls don't toggle it,
    // which would re-render every subscriber twice per poll.
    const firstLoad = get().gitStatus === null;
    if (firstLoad) set({ gitLoading: true });
    try {
      const resp = await ipc().gitGetStatus(cwd);
      // A late reply for the previous task's checkout would stand between its
      // own statuses and hide a HEAD move from what reads them in order.
      const t = activeTask();
      if (t?.path !== cwd) return;
      if (resp.success && resp.data) {
        const branch = resp.data.branch || null;
        const prev = get().gitStatusCwd === cwd ? get().gitStatus : null;
        set({
          // Keep the old object when nothing changed, so a poll of a big
          // worktree doesn't re-render every file row.
          gitStatus: prev && sameGitStatus(prev, resp.data) ? prev : resp.data,
          gitStatusCwd: cwd,
          ...(get().branchByTask[t.id] !== branch
            ? { branchByTask: { ...get().branchByTask, [t.id]: branch } }
            : {}),
        });
      }
    } catch {
      // Ignore — keep the last good status.
    } finally {
      if (firstLoad) set({ gitLoading: false });
    }
  },

  stageFiles: async (filePaths) => {
    const t = activeTask();
    if (!t || filePaths.length === 0) return;
    await ipc().gitStageFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  unstageFiles: async (filePaths) => {
    const t = activeTask();
    if (!t || filePaths.length === 0) return;
    await ipc().gitUnstageFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  stageAll: async () => {
    const t = activeTask();
    if (!t) return;
    await ipc().gitStageAll(t.path);
    await get().refreshGitStatus(t.path);
  },

  unstageAll: async () => {
    const t = activeTask();
    if (!t) return;
    await ipc().gitUnstageAll(t.path);
    await get().refreshGitStatus(t.path);
  },

  discardFiles: async (filePaths) => {
    const t = activeTask();
    if (!t || filePaths.length === 0) return;
    await ipc().gitDiscardFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  addToGitignore: async (filePath) => {
    const t = activeTask();
    if (!t) return;
    const res = await ipc().gitignoreAdd({ cwd: t.path, filePath });
    if (!res.success) console.error('[gitignore] add failed', res.error);
    await get().refreshGitStatus(t.path);
  },

  commit: async (message, options = {}) => {
    const t = activeTask();
    if (!t) return;
    const res = await ipc().gitCommit({
      cwd: t.path,
      message,
      allowEmpty: options.allowEmpty,
    });
    if (!res.success) throw new Error(res.error || 'Commit failed');
    await get().refreshGitStatus(t.path);
  },

  push: async () => {
    const t = activeTask();
    if (!t) return;
    const res = await ipc().gitPush(t.path);
    if (!res.success) throw new Error(res.error || 'Push failed');
    await get().refreshGitStatus(t.path);
  },

  watchActiveTask: (task) => {
    watchTeardown?.();
    watchTeardown = null;
    if (!task) {
      set({ gitStatus: null, gitStatusCwd: null });
      return;
    }
    const { id, path: cwd } = task;
    void get().refreshGitStatus(cwd);
    void ipc().gitWatch({ id, cwd });
    const offGit = bus.on('git:fileChanged', (changedId) => {
      if (changedId === id) void get().refreshGitStatus(cwd);
    });
    // While the all-files tree watches the task's files, a file made, deleted
    // or moved updates its status too, not only at the next poll.
    const offTree = bus.on('editor:treeChanged', (e) => {
      if (e.cwd === cwd) void get().refreshGitStatus(cwd);
    });
    // The poll catches what no watcher sees (an edit to a file already
    // changed); it rests while Dash is in the background, and on coming back
    // reads at once only if a poll was missed meanwhile (else the next one is
    // at most a period away). Git's own events still refresh it meanwhile.
    const stopPoll = clock.every(GIT_POLL_INTERVAL, () => void get().refreshGitStatus(cwd), {
      pauseWhen: 'unfocused',
    });
    watchTeardown = () => {
      offGit();
      offTree();
      void ipc().gitUnwatch(id);
      stopPoll();
    };
  },

  stopWatch: () => {
    watchTeardown?.();
    watchTeardown = null;
  },

  readBranch: async (taskId, cwd) => {
    const branch = await currentBranch(cwd);
    if (branch === undefined || get().branchByTask[taskId] === branch) return;
    set((s) => ({ branchByTask: { ...s.branchByTask, [taskId]: branch } }));
  },
}));

/** The branch `task` is on now, falling back to the one it was created on
 *  until it is read; none for a task of a plain folder. */
export function useTaskBranch(task: Pick<Task, 'id' | 'branch' | 'projectId'>): string {
  const hasGit = useProjects((s) => selectProjectHasGit(s, task.projectId));
  const live = useGit((s) => s.branchByTask[task.id]);
  return hasGit ? (live ?? task.branch) : '';
}
