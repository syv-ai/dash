import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { CommitClose, CommitStreamEvent } from '@shared/git';
import '../commitRun';

/* One commit at a time per checkout, its hooks streamed in over main's commit events. */

// commitRun reads the active task (projects store) → renderer-only modules that don't load under node.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeTaskServices: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), failure: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

type Platform = typeof import('@renderer/platform');
let run: import('../commitRun').CommitRuns;
let platform: Platform;
let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  let n = 0;
  api = makeElectronApiMock({
    'git:commitStart': vi.fn(() =>
      Promise.resolve({ success: true, data: { requestId: `r${++n}` } }),
    ),
    'git:commitCancel': vi.fn(() => Promise.resolve({ success: true })),
    'git:getStatus': vi.fn(() => Promise.resolve({ success: false })),
    'git:index': vi.fn(() => Promise.resolve({ success: true })),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
  platform = await import('@renderer/platform');
  const commitRun = await import('../commitRun');
  run = commitRun.useCommitRuns.getState();
  stops.push(commitRun.listenToCommitEvents());
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});

const emit = (payload: { requestId: string; event: CommitStreamEvent }) =>
  platform.bus.emit('git:commitEvent', payload as never);

const closed = (over: Partial<CommitClose>): CommitStreamEvent => ({
  type: 'close',
  exitCode: null,
  signal: null,
  cancelled: false,
  committed: false,
  hookFixes: [],
  ...over,
});

describe('commit run', () => {
  it('commit events update the run', async () => {
    await run.start('/wt/a', 'msg', false);
    emit({ requestId: 'r1', event: { type: 'hookResult', name: 'lint', status: 'Passed' } });
    const state = run.stateOf('/wt/a');
    expect(state.status).toBe('running');
    expect(state.status === 'running' && state.hooks.map((h) => h.name)).toEqual(['lint']);
  });

  it("another checkout's events leave the run alone", async () => {
    await run.start('/wt/a', 'msg', false);
    await run.start('/wt/b', 'msg', false);
    emit({
      requestId: 'r2',
      event: closed({ exitCode: 1 }),
    });
    expect(run.stateOf('/wt/a').status).toBe('running');
    expect(run.stateOf('/wt/b').status).toBe('failed');
  });

  it('a successful run lingers, then returns to the file list', async () => {
    vi.useFakeTimers();
    await run.start('/wt/a', 'msg', false);
    emit({
      requestId: 'r1',
      event: closed({ exitCode: 0, committed: true }),
    });
    expect(run.stateOf('/wt/a').status).toBe('success');
    vi.advanceTimersByTime(600);
    expect(run.stateOf('/wt/a').status).toBe('idle');
  });

  it.each([true, null])(
    'a cancelled run whose commit may have been made (%s) reads the checkout again',
    async (committed) => {
      await run.start('/wt/a', 'msg', false);
      emit({ requestId: 'r1', event: closed({ cancelled: true, committed }) });
      expect(run.stateOf('/wt/a')).toMatchObject({ status: 'cancelled', committed });
      expect(api['git:getStatus']).toHaveBeenCalledWith('/wt/a');
    },
  );

  it('stage fixes and retry commits again with the same message', async () => {
    await run.start('/wt/a', 'fix: x', true);
    emit({
      requestId: 'r1',
      event: closed({ exitCode: 1, hookFixes: ['a.ts', 'staged-since.ts'] }),
    });
    expect(run.autoFixPaths('/wt/a', new Set(['a.ts', 'left-out.ts']))).toEqual(['a.ts']);
    await run.stageFixesAndRetry('/wt/a', ['a.ts']);
    expect(api['git:index']).toHaveBeenCalledWith({ cwd: '/wt/a', op: 'stage', paths: ['a.ts'] });
    expect(api['git:commitStart']).toHaveBeenLastCalledWith({
      cwd: '/wt/a',
      message: 'fix: x',
      allowEmpty: true,
    });
    expect(run.stateOf('/wt/a')).toMatchObject({ status: 'running', requestId: 'r2' });
  });

  it('a second retry while one is starting commits once, and the first one is still followed', async () => {
    await run.start('/wt/a', 'fix: x', false);
    emit({ requestId: 'r1', event: closed({ exitCode: 1, hookFixes: ['a.ts'] }) });

    await Promise.all([
      run.stageFixesAndRetry('/wt/a', ['a.ts']),
      run.stageFixesAndRetry('/wt/a', ['a.ts']),
    ]);

    expect(api['git:commitStart']).toHaveBeenCalledTimes(2);
    emit({ requestId: 'r2', event: closed({ exitCode: 1 }) });
    expect(run.stateOf('/wt/a').status).toBe('failed');
    await run.stageFixesAndRetry('/wt/a', ['a.ts']);
    expect(run.stateOf('/wt/a')).toMatchObject({ status: 'running', requestId: 'r3' });
  });

  it('a commit from the popover while a retry is under way is refused, and the retry keeps its message', async () => {
    await run.start('/wt/a', 'fix: x', false);
    emit({ requestId: 'r1', event: closed({ exitCode: 1, hookFixes: ['a.ts'] }) });

    const retry = run.stageFixesAndRetry('/wt/a', ['a.ts']);
    await expect(run.start('/wt/a', 'other', false)).rejects.toThrow('already running');
    await retry;

    expect(api['git:commitStart']).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'fix: x' }),
    );
    // An answer, which the popover shows and nobody is sent.
    const { isExpected } = await import('@shared/caught');
    const refused = await run.start('/wt/a', 'other', false).catch((err: unknown) => err);
    expect(isExpected(refused)).toBe(true);
  });

  it('a failed stage says why and commits nothing more, the failed run left on screen', async () => {
    await run.start('/wt/a', 'fix: x', true);
    emit({
      requestId: 'r1',
      event: closed({ exitCode: 1 }),
    });
    const locked = "Unable to create '/wt/a/.git/index.lock': File exists.";
    api['git:index'].mockResolvedValueOnce({ success: false, error: locked, code: 'BUSY' });

    await run.stageFixesAndRetry('/wt/a', ['src/a.ts']);

    expect(platform.toast.failure).toHaveBeenCalledWith(
      'Couldn’t stage a.ts',
      expect.objectContaining({ message: locked }),
    );
    expect(api['git:commitStart']).toHaveBeenCalledTimes(1);
    expect(run.stateOf('/wt/a').status).toBe('failed');
  });

  it('cancel stops the running request once, and shows as cancelling until the run closes', async () => {
    await run.start('/wt/a', 'msg', false);
    run.cancel('/wt/a');
    run.cancel('/wt/a');
    expect(api['git:commitCancel']).toHaveBeenCalledExactlyOnceWith('r1');
    emit({ requestId: 'r1', event: { type: 'rawOutput', text: 'Interrupted (^C)' } });
    expect(run.stateOf('/wt/a')).toMatchObject({ status: 'running', cancelling: true });
    emit({ requestId: 'r1', event: closed({ cancelled: true }) });
    expect(run.stateOf('/wt/a').status).toBe('cancelled');
  });
});
