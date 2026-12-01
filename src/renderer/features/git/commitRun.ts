/**
 * One commit at a time per checkout, with its hooks streamed in over main's
 * commit events. A store, not component state: the run outlives the changes
 * panel swapping its file list for the diff editor, and the event handler is
 * subscribed once (`gitModule`), not per run.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import type { CommitStreamEvent } from '@shared/commitStream';
import { bus, clock, ipc, type Unsubscribe } from '@renderer/platform';
import { commitRunReducer, initialRunningState, type CommitRunState } from './commitRunReducer';
import { stageFiles } from './actions';
import { gitStatus } from './gitStore';

/** How long a successful run shows before the file list returns. */
const SUCCESS_LINGER_MS = 600;

interface Run {
  state: CommitRunState;
  /** Files staged when the run began: a hook's fixes among them are what to stage again. */
  staged: string[];
  message: string;
  allowEmpty: boolean;
}

const IDLE: CommitRunState = { status: 'idle' };

export interface CommitRuns {
  byCwd: Readonly<Record<string, Run>>;
  /** The run in `cwd` now. */
  stateOf: (cwd: string) => CommitRunState;
  /** Start a commit of the staged files; throws when git refuses to start. */
  start: (
    cwd: string,
    message: string,
    allowEmpty: boolean,
    stagedPaths: string[],
  ) => Promise<void>;
  cancel: (cwd: string) => void;
  /** Leave a finished run's view for the file list. */
  dismiss: (cwd: string) => void;
  /** Files a hook re-wrote: staged before the commit, unstaged after it failed. */
  autoFixPaths: (cwd: string, unstaged: ReadonlySet<string>) => string[];
  /** Stage the hook's fixes and commit again with the same message; a refused stage commits nothing. */
  stageFixesAndRetry: (cwd: string, paths: string[]) => Promise<void>;
  /** Apply one of main's commit events to the run it belongs to. */
  apply: (requestId: string, event: CommitStreamEvent) => void;
}

/** Every checkout's run; `useCommitRun` binds one to its checkout. */
export const useCommitRuns = create<CommitRuns>((set, get) => {
  const put = (cwd: string, next: Partial<Run>): void =>
    set(({ byCwd }) => {
      const run = byCwd[cwd] ?? { state: IDLE, staged: [], message: '', allowEmpty: false };
      return { byCwd: { ...byCwd, [cwd]: { ...run, ...next } } };
    });

  const begin = async (cwd: string): Promise<void> => {
    const run = get().byCwd[cwd]!;
    const res = await ipc().gitCommitStart({
      cwd,
      message: run.message,
      allowEmpty: run.allowEmpty,
    });
    if (!res.success || !res.data) throw new Error(res.error || 'Commit failed');
    put(cwd, { state: initialRunningState(res.data.requestId) });
  };

  /** After success: the checkout's status is read again, and the success shows a moment. */
  const finished = (cwd: string, success: CommitRunState): void => {
    // Ordered with the checkout's poll: a read begun before the commit can't land over this one.
    void gitStatus.refresh(cwd);
    clock.after(SUCCESS_LINGER_MS, () => {
      if (get().stateOf(cwd) === success) put(cwd, { state: IDLE });
    });
  };

  return {
    byCwd: {},
    stateOf: (cwd) => get().byCwd[cwd]?.state ?? IDLE,
    start: (cwd, message, allowEmpty, stagedPaths) => {
      put(cwd, { staged: stagedPaths, message, allowEmpty });
      return begin(cwd);
    },
    cancel: (cwd) => {
      const state = get().stateOf(cwd);
      if (state.status === 'running') void ipc().gitCommitCancel(state.requestId);
    },
    dismiss: (cwd) => put(cwd, { state: IDLE }),
    autoFixPaths: (cwd, unstaged) => {
      const run = get().byCwd[cwd];
      return run?.state.status === 'failed' ? run.staged.filter((p) => unstaged.has(p)) : [];
    },
    stageFixesAndRetry: async (cwd, paths) => {
      // A refused stage (a locked index) has said why; a commit now would leave the fixes out.
      if (!(await stageFiles(cwd, paths))) return;
      put(cwd, { staged: [...new Set([...(get().byCwd[cwd]?.staged ?? []), ...paths])] });
      try {
        await begin(cwd);
      } catch (err) {
        put(cwd, { state: IDLE });
        throw err;
      }
    },
    apply: (requestId, event) => {
      for (const [cwd, run] of Object.entries(get().byCwd)) {
        if (run.state.status !== 'running' || run.state.requestId !== requestId) continue;
        const state = commitRunReducer(run.state, event);
        put(cwd, { state });
        if (state.status === 'success') finished(cwd, state);
        return;
      }
    },
  };
});

/** Main's commit events, applied to the run they belong to. */
export function listenToCommitEvents(): Unsubscribe {
  return bus.on('git:commitEvent', ({ requestId, event }) =>
    useCommitRuns.getState().apply(requestId, event),
  );
}

/** One checkout's run, its actions (as `CommitRuns`') bound to it. */
export interface CommitRun {
  state: CommitRunState;
  /** Start a commit of the staged files; throws when git refuses to start. */
  start: (message: string, allowEmpty: boolean, stagedPaths: string[]) => Promise<void>;
  cancel: () => void;
  /** Leave a finished run's view for the file list. */
  dismiss: () => void;
  /** Files a hook re-wrote: staged before the commit, unstaged after it failed. */
  autoFixPaths: (unstagedPaths: ReadonlySet<string>) => string[];
  /** Stage the hook's fixes and commit again with the same message. */
  stageFixesAndRetry: (paths: string[]) => Promise<void>;
}

/** The run in `cwd`, with its actions bound to it: the commit button starts it, the changes panel shows it. */
export function useCommitRun(cwd: string): CommitRun {
  const state = useCommitRuns((s) => s.byCwd[cwd]?.state ?? IDLE);
  return useMemo(() => {
    const runs = useCommitRuns.getState();
    return {
      state,
      start: (message, allowEmpty, stagedPaths) =>
        runs.start(cwd, message, allowEmpty, stagedPaths),
      cancel: () => runs.cancel(cwd),
      dismiss: () => runs.dismiss(cwd),
      autoFixPaths: (unstaged) => runs.autoFixPaths(cwd, unstaged),
      stageFixesAndRetry: (paths) => runs.stageFixesAndRetry(cwd, paths),
    };
  }, [cwd, state]);
}
