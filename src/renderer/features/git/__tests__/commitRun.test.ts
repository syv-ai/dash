import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { CommitRunEvent } from '../commitRunReducer';

/* One commit at a time per checkout, its hooks streamed in over main's commit events. */

// commitRun reads the active task (projects store) → renderer-only modules that don't load under node.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeByPrefix: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

type Run = typeof import('../commitRun');
type Platform = typeof import('@renderer/platform');
let run: Run;
let platform: Platform;
let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  let n = 0;
  api = makeElectronApiMock({
    gitCommitStart: vi.fn(() => Promise.resolve({ success: true, data: { requestId: `r${++n}` } })),
    gitCommitCancel: vi.fn(() => Promise.resolve({ success: true })),
    gitStageFiles: vi.fn(() => Promise.resolve({ success: true })),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
  platform = await import('@renderer/platform');
  run = await import('../commitRun');
  stops.push(run.listenToCommitEvents());
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});

const emit = (payload: { requestId: string; event: CommitRunEvent }) =>
  platform.bus.emit('git:commitEvent', payload as never);

describe('commit run', () => {
  it('commit events update the run', async () => {
    await run.startCommit('/wt/a', 'msg', false, ['a.ts']);
    emit({ requestId: 'r1', event: { type: 'hookResult', name: 'lint', status: 'Passed' } });
    const state = run.commitRunState('/wt/a');
    expect(state.status).toBe('running');
    expect(state.status === 'running' && state.hooks.map((h) => h.name)).toEqual(['lint']);
  });

  it("another checkout's events leave the run alone", async () => {
    await run.startCommit('/wt/a', 'msg', false, []);
    await run.startCommit('/wt/b', 'msg', false, []);
    emit({ requestId: 'r2', event: { type: 'close', exitCode: 1, signal: null } });
    expect(run.commitRunState('/wt/a').status).toBe('running');
    expect(run.commitRunState('/wt/b').status).toBe('failed');
  });

  it('a successful run lingers, then returns to the file list', async () => {
    vi.useFakeTimers();
    await run.startCommit('/wt/a', 'msg', false, []);
    emit({ requestId: 'r1', event: { type: 'close', exitCode: 0, signal: null } });
    expect(run.commitRunState('/wt/a').status).toBe('success');
    vi.advanceTimersByTime(600);
    expect(run.commitRunState('/wt/a').status).toBe('idle');
  });

  it('stage fixes and retry commits again with the same message', async () => {
    await run.startCommit('/wt/a', 'fix: x', true, ['a.ts']);
    emit({ requestId: 'r1', event: { type: 'close', exitCode: 1, signal: null } });
    expect(run.autoFixPaths('/wt/a', new Set(['a.ts', 'b.ts']))).toEqual(['a.ts']);
    await run.stageFixesAndRetry('/wt/a', ['a.ts']);
    expect(api.gitCommitStart).toHaveBeenLastCalledWith({
      cwd: '/wt/a',
      message: 'fix: x',
      allowEmpty: true,
    });
    expect(run.commitRunState('/wt/a')).toMatchObject({ status: 'running', requestId: 'r2' });
  });

  it('cancel stops the running request', async () => {
    await run.startCommit('/wt/a', 'msg', false, []);
    run.cancelCommit('/wt/a');
    expect(api.gitCommitCancel).toHaveBeenCalledWith('r1');
  });
});
