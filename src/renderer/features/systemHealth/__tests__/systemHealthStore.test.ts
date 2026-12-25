import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import {
  HEALTH_HISTORY_MS,
  type HealthPoint,
  type SystemHealthSnapshot,
} from '@shared/systemHealth';
import '../systemHealthStore';

/*
 * The health popover's data: the timeline (main's record, then each
 * snapshot's point), and main's live sampling, held while the popover is open.
 */

vi.mock('@renderer/state/runtime', () => ({
  idleTaskIds: () => [],
  useRuntime: { getState: () => ({ taskActivity: {} }) },
}));
vi.mock('@renderer/state/projects', () => ({
  useProjects: { getState: () => ({ activeTaskId: null, closeTask: vi.fn() }) },
}));

const toast = vi.hoisted(() => ({ info: vi.fn(), failure: vi.fn() }));
vi.mock('@renderer/platform/toast', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toast,
}));

type Store = typeof import('../systemHealthStore');
let store: Store;

const ok = <T>(data: T) => ({ success: true as const, data });

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

let api: {
  'watch:hold': ReturnType<typeof vi.fn>;
  'watch:release': ReturnType<typeof vi.fn>;
  'systemHealth:history': ReturnType<typeof vi.fn>;
  'systemHealth:stopProcess': ReturnType<typeof vi.fn>;
};

beforeEach(async () => {
  vi.resetModules();
  api = {
    'watch:hold': vi.fn(() => Promise.resolve({ success: true })),
    'watch:release': vi.fn(() => Promise.resolve({ success: true })),
    'systemHealth:history': vi.fn(() => Promise.resolve(ok([] as HealthPoint[]))),
    'systemHealth:stopProcess': vi.fn(() => Promise.resolve(ok({ kind: 'stopped', apart: [] }))),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
  store = await import('../systemHealthStore');
});
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const snap = (at: number) =>
  ({ sampledAt: at, totalBytes: at, level: 'ok' }) as unknown as SystemHealthSnapshot;
const pt = (at: number): HealthPoint => ({ at, totalBytes: at });
const times = () => store.useSystemHealthStore.getState().history.map((p) => p.at);

describe('systemHealthStore: the timeline', () => {
  it('each snapshot adds its point; one at the same time as the last is ignored', () => {
    const { setSnapshot } = store.useSystemHealthStore.getState();
    [1, 2, 2, 3].forEach((at) => setSnapshot(snap(at)));
    expect(times()).toEqual([1, 2, 3]);
  });

  it('a snapshot older than the last (the clock went back) starts the timeline again', () => {
    const { setSnapshot } = store.useSystemHealthStore.getState();
    [10, 20, 5].forEach((at) => setSnapshot(snap(at)));
    expect(times()).toEqual([5]);
  });

  it('drops what falls out of the window behind the newest point', () => {
    const { setSnapshot } = store.useSystemHealthStore.getState();
    setSnapshot(snap(0));
    setSnapshot(snap(HEALTH_HISTORY_MS + 1));
    expect(times()).toEqual([HEALTH_HISTORY_MS + 1]);
  });

  it("main's record comes first, then the points snapshots brought meanwhile", () => {
    const { setSnapshot, setHistory } = store.useSystemHealthStore.getState();
    setSnapshot(snap(30));
    setHistory([pt(10), pt(20), pt(30)]);
    expect(times()).toEqual([10, 20, 30]);
    setSnapshot(snap(40));
    expect(times()).toEqual([10, 20, 30, 40]);
  });

  it("a point main already has, older than main's newest, does not restart the timeline", () => {
    const { setSnapshot, setHistory } = store.useSystemHealthStore.getState();
    setSnapshot(snap(20));
    setHistory([pt(10), pt(20), pt(30)]);
    expect(times()).toEqual([10, 20, 30]);
  });

  it('turning the icon off forgets the timeline', () => {
    const { setSnapshot } = store.useSystemHealthStore.getState();
    setSnapshot(snap(1));
    setSnapshot(null);
    expect(times()).toEqual([]);
    setSnapshot(snap(2));
    expect(times()).toEqual([2]);
  });
});

describe('stopLeftRunning', () => {
  beforeEach(() => {
    toast.info.mockClear();
    toast.failure.mockClear();
  });

  it("asks main to end the task's process, and says nothing when it did", async () => {
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: false });
    expect(api['systemHealth:stopProcess'].mock.calls).toEqual([
      [{ taskId: 't1', pid: 7, startedAt: 5, detached: false }],
    ]);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.failure).not.toHaveBeenCalled();
  });

  it('names what the process had started that Dash left running', async () => {
    api['systemHealth:stopProcess'].mockResolvedValueOnce(
      ok({ kind: 'stopped', apart: [{ pid: 8, command: 'vite' }] }),
    );
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: false });
    expect(toast.info).toHaveBeenCalledWith(expect.any(String), {
      description:
        'vite (pid 8). It runs in its own session and may be another Claude Code session.',
      whole: expect.any(String),
    });
  });

  it('says that an app it asked to quit goes on', async () => {
    const left = { processes: [{ pid: 7, command: 'x' }], reason: 'It was asked to quit.' };
    api['systemHealth:stopProcess'].mockResolvedValueOnce(ok({ kind: 'still-running', left }));
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: true });
    expect(toast.info).toHaveBeenCalledWith('Asked to quit, but still running', {
      description: 'x (pid 7). It was asked to quit.',
      whole: expect.any(String),
    });
  });

  it('says so when it had already ended, when the session does not run, and when it could not be stopped', async () => {
    api['systemHealth:stopProcess'].mockResolvedValueOnce(ok({ kind: 'already-ended' }));
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: false });
    expect(toast.info).toHaveBeenLastCalledWith('It had already ended');
    api['systemHealth:stopProcess'].mockResolvedValueOnce(ok({ kind: 'no-session' }));
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: false });
    expect(toast.info).toHaveBeenLastCalledWith(
      "The task's session isn't running, so nothing was stopped",
    );
    api['systemHealth:stopProcess'].mockResolvedValueOnce({
      success: false,
      error: 'no listing',
      code: 'UNAVAILABLE',
    });
    await store.stopLeftRunning('t1', { pid: 7, startedAt: 5, detached: false });
    expect(toast.failure).toHaveBeenCalledOnce();
  });
});

describe('systemHealthStore: live mode', () => {
  it('health live mode is acquired while the popover is open', async () => {
    api['systemHealth:history'].mockResolvedValue(ok([pt(5)]));
    const release = store.healthLive.acquire('popover');
    expect(api['watch:hold'].mock.calls).toEqual([[{ kind: 'health' }]]);
    await settle();
    expect(times()).toEqual([5]);
    expect(api['watch:release']).not.toHaveBeenCalled();
    release();
    await settle();
    expect(api['watch:release'].mock.calls).toEqual([[{ kind: 'health' }]]);
  });

  it('history load after close is dropped', async () => {
    const answer = later<{ success: true; data: HealthPoint[] }>();
    api['systemHealth:history'].mockReturnValue(answer.promise);
    const release = store.healthLive.acquire('popover');
    release();
    await settle();
    answer.resolve(ok([pt(5)]));
    await settle();
    expect(times()).toEqual([]);
  });

  it('a failed history load leaves the timeline as it was', async () => {
    api['systemHealth:history'].mockRejectedValue(new Error('gone'));
    store.useSystemHealthStore.getState().setSnapshot(snap(1));
    store.healthLive.acquire('popover');
    await settle();
    expect(times()).toEqual([1]);
  });

  it('a history main answers as failed leaves the timeline as it was', async () => {
    api['systemHealth:history'].mockResolvedValue({
      success: false,
      error: 'gone',
      code: 'UNKNOWN',
    });
    store.useSystemHealthStore.getState().setSnapshot(snap(1));
    store.healthLive.acquire('popover');
    await settle();
    expect(times()).toEqual([1]);
  });
});
