import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Auto-sleep as the tasks module starts it:
 * the clock, the rest rules and the stores it follows. The three stores are
 * vanilla Zustand stores.
 */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const closeTask = vi.fn(async () => {});
  return {
    closeTask,
    useProjects: createStore(() => ({
      activeTaskId: null as string | null,
      tasksByProject: {} as Record<string, Array<{ id: string; protected?: boolean }>>,
      orchestrator: null as { task: { id: string; protected?: boolean } } | null,
      closeTask,
    })),
    useRuntime: createStore(() => ({
      taskActivity: {} as Record<string, { state: string; compacting?: boolean }>,
      remoteControlStates: {} as Record<string, unknown>,
    })),
    useSettings: createStore(() => ({
      autoSleepAfter: 'off' as string,
      unseenTaskIds: new Set<string>(),
    })),
  };
});

vi.mock('@renderer/state/projects/projectsStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useProjects: s.useProjects,
}));
vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));
vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));

const { autoSleep } = await import('../autoSleeper');

const stops: Array<() => void> = [];
const unmountAll = () => stops.splice(0).forEach((stop) => stop());
function renderHook(_: unknown) {
  const stop = autoSleep();
  stops.push(stop);
  return { unmount: stop, rerender: () => {} };
}
const { useProjects, useRuntime, useSettings } = s;

const HOUR = 60 * 60_000;
const idle = { state: 'idle' };
const busy = { state: 'busy' };

beforeEach(() => {
  vi.useFakeTimers();
  s.closeTask.mockClear();
  useProjects.setState({ activeTaskId: null, tasksByProject: {}, orchestrator: null });
  useRuntime.setState({ taskActivity: {}, remoteControlStates: {} });
  useSettings.setState({ autoSleepAfter: 'off', unseenTaskIds: new Set() });
});
afterEach(() => {
  unmountAll();
  vi.useRealTimers();
});

const slept = () => s.closeTask.mock.calls.map((c) => c as unknown as [string, string]);

describe('autoSleep', () => {
  it('auto-sleep checks on the clock and sleeps idle tasks past the limit', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { a: idle, b: busy } });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR - 60_000);
    expect(slept()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(slept()).toEqual([['a', 'auto_sleep']]);
  });

  it('sleeps a task once, not on every check after', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { a: idle } });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    // closeTask is mocked, so 'a' still reads idle: its clock starts again.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(slept()).toEqual([['a', 'auto_sleep']]);
  });

  it('a protected task is not slept', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { a: idle, b: idle } });
    useProjects.setState({ tasksByProject: { p: [{ id: 'a', protected: true }, { id: 'b' }] } });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(slept()).toEqual([['b', 'auto_sleep']]);
  });

  it('the orchestrator, protected and in no project, is not slept', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { orch: idle, b: idle } });
    useProjects.setState({
      tasksByProject: { p: [{ id: 'b' }] },
      orchestrator: { task: { id: 'orch', protected: true } },
    });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(slept()).toEqual([['b', 'auto_sleep']]);
  });

  it('the task on screen, an unseen one and one under remote control are not slept', async () => {
    useSettings.setState({ autoSleepAfter: '1h', unseenTaskIds: new Set(['u']) });
    useRuntime.setState({
      taskActivity: { shown: idle, u: idle, rc: idle, free: idle },
      remoteControlStates: { rc: { url: 'https://claude.ai/rc/x' } },
    });
    useProjects.setState({ activeTaskId: 'shown' });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(slept()).toEqual([['free', 'auto_sleep']]);
  });

  it('one that was under remote control and may still be is not slept, one never seen so is', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({
      taskActivity: { was: idle, never: idle },
      remoteControlStates: { was: { url: null, unknown: true }, never: { url: null } },
    });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(slept()).toEqual([['never', 'auto_sleep']]);
  });

  it('a turn between two checks restarts the rest clock', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { a: idle } });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    // A turn and back to idle, both between checks (every 15 min for 1h).
    useRuntime.setState({ taskActivity: { a: busy } });
    useRuntime.setState({ taskActivity: { a: idle } });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(slept()).toEqual([]);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(slept()).toEqual([['a', 'auto_sleep']]);
  });

  it('off sleeps nothing', async () => {
    useRuntime.setState({ taskActivity: { a: idle } });
    renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(10 * HOUR);
    expect(slept()).toEqual([]);
  });

  it('changing the setting starts over with the new limit; turning it off stops', async () => {
    useSettings.setState({ autoSleepAfter: '2h' });
    useRuntime.setState({ taskActivity: { a: idle } });
    const h = renderHook(autoSleep);
    await vi.advanceTimersByTimeAsync(HOUR);
    useSettings.setState({ autoSleepAfter: '1h' });
    h.rerender();
    // The clocks restart with the setting: an hour from the change, not from the start.
    await vi.advanceTimersByTimeAsync(HOUR - 60_000);
    expect(slept()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(slept()).toEqual([['a', 'auto_sleep']]);
    useSettings.setState({ autoSleepAfter: 'off' });
    h.rerender();
    s.closeTask.mockClear();
    await vi.advanceTimersByTimeAsync(10 * HOUR);
    expect(slept()).toEqual([]);
  });

  it('teardown stops the clock and the store subscriptions', async () => {
    useSettings.setState({ autoSleepAfter: '1h' });
    useRuntime.setState({ taskActivity: { a: idle } });
    const h = renderHook(autoSleep);
    h.unmount();
    await vi.advanceTimersByTimeAsync(10 * HOUR);
    expect(slept()).toEqual([]);
  });
});
