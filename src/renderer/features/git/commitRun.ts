/**
 * One commit at a time per checkout, with its hooks streamed in over main's
 * commit events. A store, not component state: the run outlives the changes
 * panel swapping its file list for the diff editor, and the event handler is
 * subscribed once (`gitModule`), not per run.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { bus, clock, ipc, type Unsubscribe } from '@renderer/platform';
import {
  commitRunReducer,
  initialRunningState,
  type CommitRunEvent,
  type CommitRunState,
} from './commitRunReducer';
import { useGit } from './gitStore';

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

const useRuns = create<{ byCwd: Readonly<Record<string, Run>> }>(() => ({ byCwd: {} }));

const runOf = (cwd: string): Run | undefined => useRuns.getState().byCwd[cwd];

function put(cwd: string, next: Partial<Run>): void {
  useRuns.setState(({ byCwd }) => {
    const run = byCwd[cwd] ?? { state: IDLE, staged: [], message: '', allowEmpty: false };
    return { byCwd: { ...byCwd, [cwd]: { ...run, ...next } } };
  });
}

/** The run in `cwd` now. */
export const commitRunState = (cwd: string): CommitRunState => runOf(cwd)?.state ?? IDLE;

async function begin(cwd: string): Promise<void> {
  const run = runOf(cwd)!;
  const res = await ipc().gitCommitStart({ cwd, message: run.message, allowEmpty: run.allowEmpty });
  if (!res.success || !res.data) throw new Error(res.error || 'Commit failed');
  put(cwd, { state: initialRunningState(res.data.requestId) });
}

/** Start a commit of the staged files; throws when git refuses to start. */
export function startCommit(
  cwd: string,
  message: string,
  allowEmpty: boolean,
  stagedPaths: string[],
): Promise<void> {
  put(cwd, { staged: stagedPaths, message, allowEmpty });
  return begin(cwd);
}

export function cancelCommit(cwd: string): void {
  const state = commitRunState(cwd);
  if (state.status === 'running') void ipc().gitCommitCancel(state.requestId);
}

/** Leave a finished run's view for the file list. */
export const dismissCommit = (cwd: string): void => put(cwd, { state: IDLE });

/** Files a hook re-wrote: staged before the commit, unstaged after it failed. */
export function autoFixPaths(cwd: string, unstaged: ReadonlySet<string>): string[] {
  const run = runOf(cwd);
  return run?.state.status === 'failed' ? run.staged.filter((p) => unstaged.has(p)) : [];
}

/** Stage the hook's fixes and commit again with the same message. */
export async function stageFixesAndRetry(cwd: string, paths: string[]): Promise<void> {
  await ipc().gitStageFiles({ cwd, filePaths: paths });
  put(cwd, { staged: [...new Set([...(runOf(cwd)?.staged ?? []), ...paths])] });
  try {
    await begin(cwd);
  } catch (err) {
    put(cwd, { state: IDLE });
    throw err;
  }
}

/** After success: the checkout's status is read again, and the success shows a moment. */
function finished(cwd: string, success: CommitRunState): void {
  if (selectActiveTask(useProjects.getState())?.path === cwd) {
    void useGit.getState().refreshGitStatus(cwd);
  }
  clock.after(SUCCESS_LINGER_MS, () => {
    if (commitRunState(cwd) === success) put(cwd, { state: IDLE });
  });
}

function onEvent(requestId: string, event: CommitRunEvent): void {
  for (const [cwd, run] of Object.entries(useRuns.getState().byCwd)) {
    if (run.state.status !== 'running' || run.state.requestId !== requestId) continue;
    const state = commitRunReducer(run.state, event);
    put(cwd, { state });
    if (state.status === 'success') finished(cwd, state);
    return;
  }
}

/** Main's commit events, applied to the run they belong to. */
export function listenToCommitEvents(): Unsubscribe {
  return bus.on('git:commitEvent', ({ requestId, event }) =>
    onEvent(requestId, event as CommitRunEvent),
  );
}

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
  const state = useRuns((s) => s.byCwd[cwd]?.state ?? IDLE);
  return useMemo(
    () => ({
      state,
      start: (message, allowEmpty, stagedPaths) =>
        startCommit(cwd, message, allowEmpty, stagedPaths),
      cancel: () => cancelCommit(cwd),
      dismiss: () => dismissCommit(cwd),
      autoFixPaths: (unstaged) => autoFixPaths(cwd, unstaged),
      stageFixesAndRetry: (paths) => stageFixesAndRetry(cwd, paths),
    }),
    [cwd, state],
  );
}
