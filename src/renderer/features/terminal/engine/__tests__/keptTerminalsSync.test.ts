import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The "Terminals kept ready" wiring, as the terminal module starts it:
 * 'lowering kept-ready evicts at once', 'a remote-control change re-applies'.
 */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  return {
    setKeptReady: vi.fn(),
    useSettings: harnessedStore(createStore(() => ({ terminalsKeptReady: 5 }))),
    useRuntime: harnessedStore(
      createStore(() => ({
        remoteControlStates: {} as Record<string, unknown>,
        taskActivity: {} as Record<string, unknown>,
      })),
    ),
  };
});

vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));
vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));
vi.mock('../SessionRegistry', () => ({ sessionRegistry: { setKeptReady: s.setKeptReady } }));

const { syncKeptTerminals } = await import('../keptTerminalsSync');

const stops: Array<() => void> = [];
const unmountAll = () => stops.splice(0).forEach((stop) => stop());
function boot() {
  const stop = syncKeptTerminals();
  stops.push(stop);
  return { unmount: stop };
}

beforeEach(() => {
  s.setKeptReady.mockClear();
  s.useSettings.setState({ terminalsKeptReady: 5 });
  s.useRuntime.setState({ remoteControlStates: {}, taskActivity: {} });
});
afterEach(() => unmountAll());

const lastRemote = () => s.setKeptReady.mock.calls.at(-1)![1] as (id: string) => boolean;

describe('syncKeptTerminals', () => {
  it('applies the setting at boot', () => {
    boot();
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
    expect(s.setKeptReady.mock.calls[0]![0]).toBe(5);
  });

  it('lowering kept-ready applies the new count at once', () => {
    boot();
    s.useSettings.setState({ terminalsKeptReady: 2 });
    expect(s.setKeptReady).toHaveBeenLastCalledWith(2, expect.any(Function));
  });

  it('a remote-control change re-applies, and the check reads the live states', () => {
    boot();
    s.useRuntime.setState({ remoteControlStates: { t1: { on: true } } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(2);
    expect(lastRemote()('t1')).toBe(true);
    expect(lastRemote()('t2')).toBe(false);
  });

  it('other runtime changes do not re-apply', () => {
    boot();
    s.useRuntime.setState({ taskActivity: { t1: {} } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });

  it('teardown stops following remote control', () => {
    const h = boot();
    h.unmount();
    s.useRuntime.setState({ remoteControlStates: { t1: {} } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });
});
