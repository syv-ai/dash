import type { CommitClose, CommitStreamEvent, HookStatus } from '@shared/git';
import { plural } from '@renderer/lib';

export interface HookRecord {
  name: string;
  status: HookStatus;
  id?: string;
  exitCode?: number;
  duration?: number;
  modifiedFiles?: boolean;
  diagnostic: string;
}

interface RunningRun {
  status: 'running';
  requestId: string;
  hooks: HookRecord[];
  raw: string;
  /** Cancel was pressed; the run goes on until its hooks have ended. */
  cancelling: boolean;
}

interface FailedRun {
  status: 'failed';
  hooks: HookRecord[];
  raw: string;
  /** What ended git, when something other than Dash stopped it. */
  signal: string | null;
  /** Files the hooks rewrote, as main read them when the run ended. */
  hookFixes: string[];
}

export type CommitRunState =
  | { status: 'idle' }
  | RunningRun
  | { status: 'cancelled'; hooks: HookRecord[]; raw: string; committed: CommitClose['committed'] }
  | { status: 'success' }
  | FailedRun;

export function initialRunningState(requestId: string): CommitRunState {
  return { status: 'running', requestId, hooks: [], raw: '', cancelling: false };
}

export function commitRunReducer(state: CommitRunState, event: CommitStreamEvent): CommitRunState {
  if (state.status !== 'running') return state;
  switch (event.type) {
    case 'hookResult':
      return {
        ...state,
        hooks: [...state.hooks, { name: event.name, status: event.status, diagnostic: '' }],
      };
    case 'hookMeta': {
      const hooks = [...state.hooks];
      const last = hooks[hooks.length - 1];
      if (!last) return state;
      const updated: HookRecord = { ...last };
      if (event.key === 'id') updated.id = String(event.value);
      else if (event.key === 'exit') updated.exitCode = Number(event.value);
      else if (event.key === 'duration') updated.duration = Number(event.value);
      else if (event.key === 'modified') updated.modifiedFiles = true;
      hooks[hooks.length - 1] = updated;
      return { ...state, hooks };
    }
    case 'hookDiagnostic': {
      const hooks = [...state.hooks];
      const last = hooks[hooks.length - 1];
      if (!last) return state;
      hooks[hooks.length - 1] = {
        ...last,
        diagnostic: last.diagnostic ? `${last.diagnostic}\n${event.text}` : event.text,
      };
      return { ...state, hooks };
    }
    case 'rawOutput':
      return { ...state, raw: state.raw ? `${state.raw}\n${event.text}` : event.text };
    case 'close': {
      if (event.cancelled) {
        const { hooks, raw } = state;
        return { status: 'cancelled', hooks, raw, committed: event.committed };
      }
      const failed = state.hooks.some((h) => h.status === 'Failed');
      if (event.exitCode === 0 && !failed) return { status: 'success' };
      const { hooks, raw } = state;
      return {
        status: 'failed',
        hooks,
        raw,
        signal: event.signal,
        hookFixes: event.hookFixes,
      };
    }
  }
}

const failedHooks = (run: FailedRun) => run.hooks.filter((h) => h.status === 'Failed');

/** What a failed run is called. */
export function failedRunTitle(run: FailedRun): string {
  if (run.signal) return 'Commit stopped';
  const failed = failedHooks(run).length;
  if (failed === 0) return 'Commit failed';
  return `${plural(failed, 'hook')} ${failed === 1 ? 'needs' : 'need'} fixes`;
}

/**
 * How many files a hook rewrote that the person can stage and commit again in
 * one go: none after a git that was stopped, as one stopped in its post-commit
 * hook had committed already, and a retry would commit what was left out.
 */
export function retryableFixes(run: FailedRun, autoFixCount: number): number {
  return run.signal ? 0 : autoFixCount;
}

/** What to do about a failed run; `autoFixCount` is how many files a hook rewrote. */
export function failedRunHint(run: FailedRun, autoFixCount: number): string {
  if (run.signal) {
    return `Git was stopped (${run.signal}). If your changes are still staged, commit again.`;
  }
  if (autoFixCount === 0) return 'Fix the reported errors, then commit again.';
  const needsManual = failedHooks(run).some((h) => !h.modifiedFiles && h.diagnostic.length > 0);
  const files = plural(autoFixCount, 'file');
  return needsManual
    ? `${files} auto-fixed · some failures need manual fixes too`
    : `${files} ${autoFixCount === 1 ? 'was' : 'were'} auto-fixed and unstaged.`;
}
