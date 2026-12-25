/**
 * One commit at a time per checkout, with its hooks streamed in over main's
 * commit events. A store, not component state: the run outlives the changes
 * panel swapping its file list for the diff editor, and the event handler is
 * subscribed once (`gitModule`), not per run.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { ExpectedError } from '@shared/caught';
import type { CommitStreamEvent } from '@shared/git';
import { bus, clock, ipc, unwrap, type Unsubscribe } from '@renderer/platform';
import { commitRunReducer, initialRunningState, type CommitRunState } from './commitRunReducer';
import { stageFiles } from './actions';
import { gitStatus } from './gitStore';

/** How long a successful run shows before the file list returns. */
const SUCCESS_LINGER_MS = 600;

interface Run {
  state: CommitRunState;
  message: string;
  allowEmpty: boolean;
}

const IDLE: CommitRunState = { status: 'idle' };

export interface CommitRuns {
  byCwd: Readonly<Record<string, Run>>;
  /** The run in `cwd` now. */
  stateOf: (cwd: string) => CommitRunState;
  /** Start a commit of the staged files; throws when git refuses to start, or one is under way. */
  start: (cwd: string, message: string, allowEmpty: boolean) => Promise<void>;
  cancel: (cwd: string) => void;
  /** Leave a finished run's view for the file list. */
  dismiss: (cwd: string) => void;
  /** Files a failed run's hooks rewrote, those still unstaged. */
  autoFixPaths: (cwd: string, unstaged: ReadonlySet<string>) => string[];
  /** Stage the hook's fixes and commit again with the same message; a refused stage commits nothing.
   *  Ignored while a commit is under way. */
  stageFixesAndRetry: (cwd: string, paths: string[]) => Promise<void>;
  /** Apply one of main's commit events to the run it belongs to. */
  apply: (requestId: string, event: CommitStreamEvent) => void;
}

/** Every checkout's run; `useCommitRun` binds one to its checkout. */
export const useCommitRuns = create<CommitRuns>((set, get) => {
  const put = (cwd: string, next: Partial<Run>): void =>
    set(({ byCwd }) => {
      const run = byCwd[cwd] ?? { state: IDLE, message: '', allowEmpty: false };
      return { byCwd: { ...byCwd, [cwd]: { ...run, ...next } } };
    });

  // A checkout from the click until main has spawned its commit: the state says
  // 'running' only then, and a second start would take the first's events.
  const starting = new Set<string>();

  /** Runs `start` unless a commit is under way in `cwd`; whether it ran. */
  const startAlone = async (cwd: string, start: () => Promise<void>): Promise<boolean> => {
    if (starting.has(cwd) || get().stateOf(cwd).status === 'running') return false;
    starting.add(cwd);
    try {
      await start();
      return true;
    } finally {
      starting.delete(cwd);
    }
  };

  const begin = async (cwd: string): Promise<void> => {
    const run = get().byCwd[cwd]!;
    const { requestId } = unwrap(
      await ipc().invoke('git:commitStart', {
        cwd,
        message: run.message,
        allowEmpty: run.allowEmpty,
      }),
    );
    put(cwd, { state: initialRunningState(requestId) });
  };

  /** A success shows a moment, then the file list returns. */
  const linger = (cwd: string, success: CommitRunState): void => {
    clock.after(SUCCESS_LINGER_MS, () => {
      if (get().stateOf(cwd) === success) put(cwd, { state: IDLE });
    });
  };

  return {
    byCwd: {},
    stateOf: (cwd) => get().byCwd[cwd]?.state ?? IDLE,
    start: async (cwd, message, allowEmpty) => {
      const started = await startAlone(cwd, () => {
        put(cwd, { message, allowEmpty });
        return begin(cwd);
      });
      if (!started) throw new ExpectedError('A commit is already running here.');
    },
    cancel: (cwd) => {
      const state = get().stateOf(cwd);
      if (state.status !== 'running' || state.cancelling) return;
      put(cwd, { state: { ...state, cancelling: true } });
      void ipc().invoke('git:commitCancel', state.requestId);
    },
    dismiss: (cwd) => put(cwd, { state: IDLE }),
    autoFixPaths: (cwd, unstaged) => {
      const state = get().stateOf(cwd);
      return state.status === 'failed' ? state.hookFixes.filter((p) => unstaged.has(p)) : [];
    },
    stageFixesAndRetry: async (cwd, paths) => {
      await startAlone(cwd, async () => {
        // A refused stage (a locked index) has said why; a commit now would leave the fixes out.
        if (!(await stageFiles(cwd, paths))) return;
        try {
          await begin(cwd);
        } catch (err) {
          put(cwd, { state: IDLE });
          throw err;
        }
      });
    },
    apply: (requestId, event) => {
      for (const [cwd, run] of Object.entries(get().byCwd)) {
        if (run.state.status !== 'running' || run.state.requestId !== requestId) continue;
        const state = commitRunReducer(run.state, event);
        put(cwd, { state });
        // Ordered with the checkout's poll: a read begun before the commit can't land over this one.
        if (event.type === 'close' && event.committed !== false) void gitStatus.refresh(cwd);
        if (state.status === 'success') linger(cwd, state);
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
  start: (message: string, allowEmpty: boolean) => Promise<void>;
  cancel: () => void;
  /** Leave a finished run's view for the file list. */
  dismiss: () => void;
  /** Files a failed run's hooks rewrote, those still unstaged. */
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
      start: (message, allowEmpty) => runs.start(cwd, message, allowEmpty),
      cancel: () => runs.cancel(cwd),
      dismiss: () => runs.dismiss(cwd),
      autoFixPaths: (unstaged) => runs.autoFixPaths(cwd, unstaged),
      stageFixesAndRetry: (paths) => runs.stageFixesAndRetry(cwd, paths),
    };
  }, [cwd, state]);
}
