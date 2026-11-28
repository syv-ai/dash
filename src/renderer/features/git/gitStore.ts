import { create } from 'zustand';
import type { GitStatus, PullRequestInfo, Project, Task } from '@shared/types';
import {
  branchPrs,
  clearBranchPrs,
  prDetectionTargets,
  prTargetFor,
  refreshBranchPrs,
  type BranchPrs,
} from '@renderer/features/review/prStore';
import { useProjects, selectActiveTask, selectProjectHasGit } from '@renderer/state/projects';
import { clock } from '@renderer/platform';
import { replaceEqualDeep } from '@renderer/lib';

const GIT_POLL_INTERVAL = 5000;
const PR_POLL_INTERVAL = 30_000;
/** How long a burst of HEAD moves (a rebase, a pull, commit then push)
 *  settles before the task's PRs are fetched again. */
export const PR_REDETECT_DEBOUNCE = 1_500;

type Updater<T> = T | ((prev: T) => T);
const apply = <T>(v: Updater<T>, prev: T): T =>
  typeof v === 'function' ? (v as (p: T) => T)(prev) : v;

const activeTask = (): Task | null => selectActiveTask(useProjects.getState());

/** The branch checked out at `cwd` (null: detached), or undefined when it can't be read. */
async function currentBranch(cwd: string): Promise<string | null | undefined> {
  try {
    const resp = await window.electronAPI.gitCurrentBranch(cwd);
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
  /** The PRs standing for the active task's branch now, newest first (see relevantPrs). */
  prs: PullRequestInfo[];
  /** The same per task, for the sidebar rows and ProjectView cards. */
  prByTask: Record<string, PullRequestInfo[]>;
  /** Per task, every PR from its branch, newest first: the list behind its PR badge. */
  branchPrsByTask: Record<string, PullRequestInfo[]>;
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
  detectPr: (project: Project | null, task: Task | null, branch: string | null) => void;
  stopPrDetect: () => void;
  /** Fetch each task's PRs in parallel (main reads its live branch); fill prByTask. */
  detectProjectPrs: (project: Project, tasks: Task[]) => Promise<void>;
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

// Non-reactive singleton resources (only ever one active task watched / one PR poll).
let watchTeardown: (() => void) | null = null;
let prTeardown: (() => void) | null = null;
/** The active PR detection's debounced refetch; null while none runs. */
let prRedetect: (() => void) | null = null;
/** The task the PR detection runs for: its answer is dropped once another is detected. */
let prDetected: string | null = null;
/** What the PR detection last ran for: a re-run because the task's branch
 *  changed waits out the debounce; a task switch (or anything else) fetches
 *  at once. */
let prLast: { taskId: string; branch: string | null } | null = null;

export const useGit = create<GitStore>((set, get) => ({
  gitStatus: null,
  gitStatusCwd: null,
  gitLoading: false,
  prs: [],
  prByTask: {},
  branchPrsByTask: {},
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
      const resp = await window.electronAPI.gitGetStatus(cwd);
      if (resp.success && resp.data) {
        const t = activeTask();
        const branch = resp.data.branch || null;
        const prev = get().gitStatusCwd === cwd ? get().gitStatus : null;
        if (t?.path === cwd && prev && headMoved(prev, resp.data)) prRedetect?.();
        set({
          // Keep the old object when nothing changed, so a poll of a big
          // worktree doesn't re-render every file row.
          gitStatus: prev && sameGitStatus(prev, resp.data) ? prev : resp.data,
          gitStatusCwd: cwd,
          ...(t?.path === cwd && get().branchByTask[t.id] !== branch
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
    await window.electronAPI.gitStageFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  unstageFiles: async (filePaths) => {
    const t = activeTask();
    if (!t || filePaths.length === 0) return;
    await window.electronAPI.gitUnstageFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  stageAll: async () => {
    const t = activeTask();
    if (!t) return;
    await window.electronAPI.gitStageAll(t.path);
    await get().refreshGitStatus(t.path);
  },

  unstageAll: async () => {
    const t = activeTask();
    if (!t) return;
    await window.electronAPI.gitUnstageAll(t.path);
    await get().refreshGitStatus(t.path);
  },

  discardFiles: async (filePaths) => {
    const t = activeTask();
    if (!t || filePaths.length === 0) return;
    await window.electronAPI.gitDiscardFiles({ cwd: t.path, filePaths });
    await get().refreshGitStatus(t.path);
  },

  addToGitignore: async (filePath) => {
    const t = activeTask();
    if (!t) return;
    const res = await window.electronAPI.gitignoreAdd({ cwd: t.path, filePath });
    if (!res.success) console.error('[gitignore] add failed', res.error);
    await get().refreshGitStatus(t.path);
  },

  commit: async (message, options = {}) => {
    const t = activeTask();
    if (!t) return;
    const res = await window.electronAPI.gitCommit({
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
    const res = await window.electronAPI.gitPush(t.path);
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
    void window.electronAPI.gitWatch({ id, cwd });
    const offGit = window.electronAPI.onGitFileChanged((changedId) => {
      if (changedId === id) void get().refreshGitStatus(cwd);
    });
    // While the all-files tree watches the task's files, a file made, deleted
    // or moved updates its status too, not only at the next poll.
    const offTree = window.electronAPI.onEditorTreeChanged((e) => {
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
      void window.electronAPI.gitUnwatch(id);
      stopPoll();
    };
  },

  stopWatch: () => {
    watchTeardown?.();
    watchTeardown = null;
  },

  detectPr: (project, task, branch) => {
    prTeardown?.();
    prTeardown = null;
    // A lookup still under way for the task detected before is dropped.
    if (prDetected && prDetected !== task?.id) branchPrs.invalidate(prDetected);
    prDetected = task?.id ?? null;
    set({ prs: [] });
    const branchMoved = !!task && prLast?.taskId === task.id && prLast.branch !== branch;
    prLast = task && { taskId: task.id, branch };

    const defaultBranch = project?.baseRef || project?.gitBranch || 'main';
    if (!branch || !project?.isGitRepo || branch === defaultBranch) {
      if (task) clearBranchPrs(task.id);
      return;
    }

    let cancelled = false;
    let redetectTimer: ReturnType<typeof setTimeout> | undefined;
    const target = prTargetFor(project, task?.path || project.path, task?.id);

    // Through the PR cache, which keeps the latest answer per task; a failed
    // or superseded lookup keeps what the task showed.
    const fetchPrs = async () => {
      const found = await refreshBranchPrs(target).catch(() => null);
      if (cancelled || found === null) return;
      set((s) => ({ prs: replaceEqualDeep(s.prs, found.current) }));
    };

    const redetectSoon = () => {
      clearTimeout(redetectTimer);
      redetectTimer = setTimeout(() => void fetchPrs(), PR_REDETECT_DEBOUNCE);
    };
    if (branchMoved) redetectSoon();
    else void fetchPrs();
    const interval = setInterval(() => void fetchPrs(), PR_POLL_INTERVAL);
    prRedetect = redetectSoon;
    prTeardown = () => {
      cancelled = true;
      clearInterval(interval);
      clearTimeout(redetectTimer);
      prRedetect = null;
    };
  },

  stopPrDetect: () => {
    prTeardown?.();
    prTeardown = null;
  },

  detectProjectPrs: async (project, tasks) => {
    const targets = prDetectionTargets(project, tasks);
    // A failed lookup keeps what the task showed (the PR cache's rule).
    const [, branches] = await Promise.all([
      Promise.all(targets.map((t) => refreshBranchPrs(t).catch(() => null))),
      Promise.all(targets.map(async (t) => [t.taskId, await currentBranch(t.cwd)] as const)),
    ]);
    const read = branches.filter((r): r is readonly [string, string | null] => r[1] !== undefined);
    set((s) => ({
      branchByTask: replaceEqualDeep(s.branchByTask, {
        ...s.branchByTask,
        ...Object.fromEntries(read),
      }),
    }));
  },
}));

/** Write tasks' PRs, keeping each list that didn't change (`replaceEqualDeep`):
 *  a poll that finds the same PRs re-renders no row. */
function setTaskPrs(found: Record<string, BranchPrs>): void {
  const pick = (key: keyof BranchPrs) =>
    Object.fromEntries(Object.entries(found).map(([id, f]) => [id, f[key]]));
  useGit.setState((s) => ({
    prByTask: replaceEqualDeep(s.prByTask, { ...s.prByTask, ...pick('current') }),
    branchPrsByTask: replaceEqualDeep(s.branchPrsByTask, {
      ...s.branchPrsByTask,
      ...pick('all'),
    }),
  }));
}

// The PR cache is the source: what it holds per task shows here.
branchPrs.watch((taskId, state) => {
  if (state.data) setTaskPrs({ [taskId]: state.data });
});

/** The branch `task` is on now, falling back to the one it was created on
 *  until it is read; none for a task of a plain folder. */
export function useTaskBranch(task: Pick<Task, 'id' | 'branch' | 'projectId'>): string {
  const hasGit = useProjects((s) => selectProjectHasGit(s, task.projectId));
  const live = useGit((s) => s.branchByTask[task.id]);
  return hasGit ? (live ?? task.branch) : '';
}
