import { create } from 'zustand';
import { caught, ExpectedError } from '@shared/caught';
import type { GitStatus } from '@shared/git';
import type { Task } from '@shared/types';
import { useProjects, selectProjectHasGit } from '@renderer/state/projects';
import { onTreeChanged } from '@renderer/features/files';
import {
  bus,
  clock,
  createGeneration,
  createResource,
  createWatch,
  ipc,
  request,
  useResource,
  type Generation,
  type Resource,
  type ShownState,
  type Token,
} from '@renderer/platform';

const GIT_POLL_INTERVAL = 5000;

/** The branch checked out at `cwd` (null: detached), or undefined when it can't be read. */
async function currentBranch(cwd: string): Promise<string | null | undefined> {
  try {
    const resp = await ipc().invoke('git:currentBranch', cwd);
    return resp.success ? (resp.data ?? null) : undefined;
  } catch (err) {
    caught('gitStore.currentBranch', err);
    return undefined;
  }
}

export interface GitState {
  /** Each task's checked-out branch as last read (null: detached HEAD); unlike
   *  `task.branch`, it follows a session that switched. Read via useTaskBranch. */
  branchByTask: Record<string, string | null>;
  /** The commit graph on show: its project, not necessarily the active one, and
   *  the commit it opens on, if any (from blame's card, say). */
  shownCommitGraph: { projectId: string; focusHash: string | null } | null;
}

export interface GitActions {
  /** Show a project's commit graph over the app; the selection stays as it is, so closing it loses nothing.
   *  A plain folder has no commits to graph: nothing opens. */
  openCommitGraph: (projectId: string, focusHash?: string) => void;
  closeCommitGraph: () => void;
  /** Read the branch checked out in a task's folder into `branchByTask`; a failed read keeps the last. */
  readBranch: (taskId: string, cwd: string) => Promise<void>;
}

export type GitStore = GitState & GitActions;

/** Whether two statuses hold the same branch, HEAD, upstream, counts and file changes, in order. */
export function sameGitStatus(a: GitStatus, b: GitStatus): boolean {
  if (
    a.branch !== b.branch ||
    a.headSha !== b.headSha ||
    a.hasUpstream !== b.hasUpstream ||
    a.upstream?.remote !== b.upstream?.remote ||
    a.upstream?.branch !== b.upstream?.branch ||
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

/** Whether HEAD or its upstream moved, so the task's PR lookup is stale (a PR
 *  may have opened, been pushed to or merged since). */
export function headMoved(a: GitStatus, b: GitStatus): boolean {
  return (
    a.branch !== b.branch ||
    a.headSha !== b.headSha ||
    a.hasUpstream !== b.hasUpstream ||
    a.ahead !== b.ahead ||
    a.behind !== b.behind
  );
}

/**
 * The order of each checkout's branch reads (a status's, `readBranch`'s): a
 * read lands only while no later one has begun, so an older branch never
 * replaces a newer one, whichever reply comes last. The checkouts read
 * least lately go past `BRANCH_READS_KEPT`, their reads in flight dropped
 * (the next read of one starts it afresh).
 */
const BRANCH_READS_KEPT = 64;
const branchReads = new Map<string, Generation>();
function beginBranchRead(cwd: string): Token {
  const reads = branchReads.get(cwd) ?? createGeneration();
  // In use order: the least lately read first.
  branchReads.delete(cwd);
  branchReads.set(cwd, reads);
  for (const [old, oldReads] of branchReads) {
    if (branchReads.size <= BRANCH_READS_KEPT) break;
    oldReads.end();
    branchReads.delete(old);
  }
  return reads.begin();
}

/** Write `branch` for every task whose folder is `cwd` (tasks may share one). */
function recordBranch(cwd: string, branch: string | null): void {
  const ids = Object.values(useProjects.getState().tasksByProject)
    .flat()
    .filter((t) => t.path === cwd)
    .map((t) => t.id);
  const known = useGit.getState().branchByTask;
  if (ids.every((id) => known[id] === branch)) return;
  useGit.setState({
    branchByTask: { ...known, ...Object.fromEntries(ids.map((id) => [id, branch])) },
  });
}

/**
 * A checkout's git status, keyed by its folder: a reader gets its own
 * checkout's status or none, never another's, and per folder the latest read
 * begun wins (a poll begun before an action's refresh never lands over it).
 * Unchanged, a read keeps the object (`sameGitStatus`), so a big worktree's
 * rows don't re-render; a failed one keeps the last good status, stale.
 */
export const gitStatus: Resource<string, GitStatus> = createResource({
  name: 'gitStatus',
  key: (cwd: string) => cwd,
  equal: sameGitStatus,
  fetch: async (cwd: string) => {
    // The status names the branch: one of the checkout's branch reads.
    const branchRead = beginBranchRead(cwd);
    const status = await request('git:getStatus', cwd);
    // A reply without one (not a repo after all) keeps the last, like a failure.
    if (!status) throw new ExpectedError(`No git status for ${cwd}`);
    if (branchRead.current) recordBranch(cwd, status.branch || null);
    return status;
  },
});

/**
 * `cwd`'s status for its readers: nothing until its own is in, never another
 * checkout's (no `keepPrevious`: rows act on what they show). A null `cwd`
 * (a plain folder) reads nothing.
 */
export const useGitStatus = (cwd: string | null): ShownState<GitStatus> =>
  useResource(gitStatus, cwd);

/**
 * Read `cwd` again for what the watch heard. A read in flight is joined and one
 * more queued after it: what was heard may postdate it, and events superseding
 * each read in turn would let none land. Anything heard meanwhile is skipped:
 * the queued read will see it.
 */
const readAfter = new Set<string>();
function readAgain(cwd: string): void {
  if (readAfter.has(cwd)) return;
  if (!gitStatus.fetching(cwd)) {
    void gitStatus.refresh(cwd);
    return;
  }
  readAfter.add(cwd);
  // Its failure is the status's to carry; the read after it runs either way.
  const after = () => {
    if (readAfter.delete(cwd)) readAgain(cwd);
  };
  gitStatus.ensure(cwd).then(after, after);
}

/**
 * The active task's status watch, which the git module holds: main's watch on
 * its checkout, git's events and the tree's, and the poll, each reading the
 * status again. Starting it reads at once: a status kept from the last visit
 * is this task's own but old (HEAD may have moved meanwhile), so it stays
 * shown, stale, while it is read again in place.
 */
export const statusWatch = createWatch<{ id: string; cwd: string }>({
  // As main keys its git watch: one per task.
  key: ({ id }) => id,
  start: ({ id, cwd }) => {
    // `invalidate` reads a key someone holds already; else read it here.
    gitStatus.invalidate(cwd);
    if (!gitStatus.fetching(cwd)) void gitStatus.refresh(cwd);
    void ipc()
      .invoke('watch:hold', { kind: 'git', id, cwd })
      .catch((err: unknown) => caught('gitStore.hold', err));
    const offGit = bus.on('git:statusChanged', ({ id: changedId }) => {
      if (changedId === id) readAgain(cwd);
    });
    // While the all-files tree watches the task's files, a file made, deleted
    // or moved updates its status too, not only at the next poll.
    const offTree = onTreeChanged((changed) => {
      if (changed === cwd) readAgain(cwd);
    });
    // The poll catches what no watcher sees (an edit to a file already
    // changed); it rests while Dash is in the background, and on coming back
    // reads at once only if a poll was missed meanwhile (else the next one is
    // at most a period away). Git's own events still refresh it meanwhile.
    const stopPoll = clock.every(GIT_POLL_INTERVAL, () => readAgain(cwd), {
      pauseWhen: 'unfocused',
    });
    return () => {
      offGit();
      offTree();
      readAfter.delete(cwd);
      void ipc()
        .invoke('watch:release', { kind: 'git', id, cwd })
        .catch((err: unknown) => caught('gitStore.release', err));
      stopPoll();
    };
  },
});

export const useGit = create<GitStore>((set, get) => ({
  branchByTask: {},
  shownCommitGraph: null,

  openCommitGraph: (projectId, focusHash) => {
    if (!selectProjectHasGit(useProjects.getState(), projectId)) return;
    set({ shownCommitGraph: { projectId, focusHash: focusHash ?? null } });
  },
  closeCommitGraph: () => set({ shownCommitGraph: null }),

  readBranch: async (taskId, cwd) => {
    const read = beginBranchRead(cwd);
    const branch = await currentBranch(cwd);
    if (!read.current || branch === undefined || get().branchByTask[taskId] === branch) return;
    set((s) => ({ branchByTask: { ...s.branchByTask, [taskId]: branch } }));
  },
}));

/** The branch `task` is on now, falling back to the one it was created on
 *  until it is read; none for no task, or one of a plain folder. */
export function useTaskBranch(task: Pick<Task, 'id' | 'branch' | 'projectId'> | undefined): string {
  const hasGit = useProjects((s) => !!task && selectProjectHasGit(s, task.projectId));
  const live = useGit((s) => (task ? s.branchByTask[task.id] : undefined));
  return task && hasGit ? (live ?? task.branch) : '';
}
