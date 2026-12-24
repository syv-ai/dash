// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CommitClose, HookStatus } from '@shared/git';
import { CommitRunView } from '../CommitRunView';
import { commitRunReducer, initialRunningState, type HookRecord } from '../commitRunReducer';

const hooks = (n: number, over: Partial<HookRecord> = {}): HookRecord[] =>
  Array.from({ length: n }, (_, i) => ({
    name: `hook-${i}`,
    status: 'Failed' as HookStatus,
    diagnostic: '',
    ...over,
  }));

const show = (state: Parameters<typeof CommitRunView>[0]['state'], autoFixCount = 0) =>
  render(
    <CommitRunView
      state={state}
      autoFixCount={autoFixCount}
      onCancel={() => {}}
      onBackToFiles={() => {}}
      onStageFixesAndRetry={() => {}}
    />,
  );
const failed = (records: HookRecord[]): Parameters<typeof CommitRunView>[0]['state'] => ({
  status: 'failed',
  hooks: records,
  raw: '',
  signal: null,
  committed: false,
  hookFixes: [],
});
const running = (
  records: HookRecord[],
  cancelling = false,
): Parameters<typeof CommitRunView>[0]['state'] => ({
  status: 'running',
  requestId: 'r1',
  hooks: records,
  raw: '',
  cancelling,
});

/** The panel after a run whose last hook had `status`, closed as main reports it. */
const showClosed = (status: HookStatus, over: Partial<CommitClose>) => {
  let state = commitRunReducer(initialRunningState('r1'), {
    type: 'hookResult',
    name: 'notify',
    status,
  });
  state = commitRunReducer(state, {
    type: 'close',
    exitCode: null,
    signal: null,
    cancelled: false,
    committed: true,
    hookFixes: [],
    ...over,
  });
  if (state.status === 'idle' || state.status === 'success') throw new Error('no panel');
  show(state);
};

afterEach(cleanup);

describe('a run that made its commit', () => {
  it('says so, and counts the failed hook without placing it before or after', () => {
    showClosed('Failed', { exitCode: 0 });
    expect(screen.getByText('Commit created')).toBeTruthy();
    expect(screen.getByText('1 hook failed')).toBeTruthy();
    expect(screen.queryByText(/needs fixes/)).toBeNull();
    // Some changes may have been left unstaged.
    expect(screen.getByText('Your staged changes are committed.')).toBeTruthy();
  });

  it.each([
    [{ signal: 'SIGKILL' }, 'git was stopped after it (SIGKILL)'],
    [{ exitCode: 128 }, 'git failed after it'],
  ])('says so when git itself ended badly after it (%o)', (end, trouble) => {
    showClosed('Passed', end);
    expect(screen.getByText('Commit created')).toBeTruthy();
    expect(screen.getByText(trouble)).toBeTruthy();
  });
});

describe('CommitRunView counts', () => {
  it.each([
    [1, '1 hook needs fixes', '1 file was auto-fixed and unstaged.', 'Stage 1 fix & retry'],
    [2, '2 hooks need fixes', '2 files were auto-fixed and unstaged.', 'Stage 2 fixes & retry'],
  ])('reads right for %i failed and fixed', (n, title, hint, retry) => {
    show(failed(hooks(n, { modifiedFiles: true })), n);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.getByRole('button', { name: retry })).toBeTruthy();
  });

  it.each([
    [1, '1 file auto-fixed · some failures need manual fixes too'],
    [2, '2 files auto-fixed · some failures need manual fixes too'],
  ])('reads right for %i fixed beside a failure to fix by hand', (n, hint) => {
    show(failed(hooks(1, { diagnostic: 'a.ts:1: unused' })), n);
    expect(screen.getByText(hint)).toBeTruthy();
  });

  it.each([
    [1, '1 hook so far'],
    [2, '2 hooks so far'],
  ])('reads right for %i run so far', (n, subtitle) => {
    show(running(hooks(n, { status: 'Passed' })));
    expect(screen.getByText(subtitle)).toBeTruthy();
  });
});

it('a cancel under way says so and cannot be pressed again', () => {
  show(running([], true));
  expect(screen.getByText('Cancelling…')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(true);
});
