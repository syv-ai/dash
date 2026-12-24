import { describe, it, expect } from 'vitest';
import type { CommitStreamEvent } from '@shared/git';
import {
  commitRunReducer,
  failedRunHint,
  failedRunTitle,
  initialRunningState,
  retryableFixes,
} from '../commitRunReducer';

const REQ = 'req-1';
const CLOSE: Extract<CommitStreamEvent, { type: 'close' }> = {
  type: 'close',
  exitCode: null,
  signal: null,
  cancelled: false,
  committed: false,
  hookFixes: [],
};

function reduce(events: CommitStreamEvent[]) {
  let state = initialRunningState(REQ);
  for (const e of events) state = commitRunReducer(state, e);
  return state;
}

describe('commitRunReducer', () => {
  it('starts in running with empty hooks', () => {
    const s = initialRunningState(REQ);
    expect(s.status).toBe('running');
    if (s.status === 'running') {
      expect(s.hooks).toEqual([]);
      expect(s.requestId).toBe(REQ);
    }
  });

  it('appends a hook on hookResult', () => {
    const s = reduce([{ type: 'hookResult', name: 'black', status: 'Passed' }]);
    if (s.status !== 'running') throw new Error('expected running');
    expect(s.hooks).toEqual([{ name: 'black', status: 'Passed', diagnostic: '' }]);
  });

  it('folds meta onto the current hook', () => {
    const s = reduce([
      { type: 'hookResult', name: 'black', status: 'Failed' },
      { type: 'hookMeta', key: 'id', value: 'black' },
      { type: 'hookMeta', key: 'exit', value: 1 },
      { type: 'hookMeta', key: 'modified', value: true },
    ]);
    if (s.status !== 'running') throw new Error('expected running');
    const h = s.hooks[0]!;
    expect(h.id).toBe('black');
    expect(h.exitCode).toBe(1);
    expect(h.modifiedFiles).toBe(true);
  });

  it('appends diagnostic lines to current hook', () => {
    const s = reduce([
      { type: 'hookResult', name: 'ruff', status: 'Failed' },
      { type: 'hookDiagnostic', text: 'src/foo.py:1:1: F401' },
      { type: 'hookDiagnostic', text: 'src/bar.py:2:1: F401' },
    ]);
    if (s.status !== 'running') throw new Error('expected running');
    expect(s.hooks[0]!.diagnostic).toBe('src/foo.py:1:1: F401\nsrc/bar.py:2:1: F401');
  });

  it('settles to success when close.exitCode is 0 and no failures', () => {
    const s = reduce([
      { type: 'hookResult', name: 'black', status: 'Passed' },
      { ...CLOSE, exitCode: 0, committed: true },
    ]);
    expect(s.status).toBe('success');
  });

  it('settles to cancelled when the commit was cancelled', () => {
    const s = reduce([
      { type: 'hookResult', name: 'black', status: 'Passed' },
      { ...CLOSE, exitCode: null, signal: 'SIGTERM', cancelled: true },
    ]);
    expect(s.status).toBe('cancelled');
  });

  it('settles to cancelled on Windows, where the tree kill ends git with exit 1', () => {
    const s = reduce([{ ...CLOSE, exitCode: 1, signal: null, cancelled: true }]);
    expect(s.status).toBe('cancelled');
  });

  it('settles to failed when exitCode is non-zero', () => {
    const s = reduce([
      { type: 'hookResult', name: 'ruff', status: 'Failed' },
      { ...CLOSE, exitCode: 1, signal: null, cancelled: false },
    ]);
    expect(s.status).toBe('failed');
    if (s.status === 'failed') {
      expect(s.hooks).toHaveLength(1);
    }
  });

  it('says git was stopped, not that there are errors to fix, when a signal ended it', () => {
    for (const hooks of [[], [{ type: 'hookResult', name: 'ruff', status: 'Failed' }]] as const) {
      const s = reduce([
        ...hooks,
        { ...CLOSE, exitCode: null, signal: 'SIGKILL', cancelled: false },
      ]);
      if (s.status !== 'failed') throw new Error('expected failed');
      expect(failedRunTitle(s)).toBe('Commit stopped');
      expect(retryableFixes(s, 2)).toBe(0);
      expect(failedRunHint(s, 2)).toContain(
        'Git was stopped (SIGKILL) before the commit was created',
      );
    }
  });

  it("says it can't tell whether a stopped git made the commit when git can't be read", () => {
    const s = reduce([{ ...CLOSE, signal: 'SIGKILL', committed: null }]);
    if (s.status !== 'failed') throw new Error('expected failed');
    expect(failedRunHint(s, 0)).toContain('couldn’t tell if the commit was created');
  });

  it("offers a failed hook's rewritten files to stage and retry", () => {
    const s = reduce([
      { type: 'hookResult', name: 'black', status: 'Failed' },
      { ...CLOSE, exitCode: 1, signal: null, cancelled: false },
    ]);
    if (s.status !== 'failed') throw new Error('expected failed');
    expect(retryableFixes(s, 2)).toBe(2);
  });

  it('collects raw output before any hookResult', () => {
    const s = reduce([
      { type: 'rawOutput', text: 'fatal: not a git repo' },
      { ...CLOSE, exitCode: 128, signal: null, cancelled: false },
    ]);
    expect(s.status).toBe('failed');
    if (s.status === 'failed') {
      expect(s.raw).toBe('fatal: not a git repo');
      expect(s.hooks).toEqual([]);
    }
  });
});
