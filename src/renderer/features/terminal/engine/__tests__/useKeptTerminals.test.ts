import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

/*
 * The "Terminals kept ready" wiring (P7.6 moves it to the terminal module):
 * 'lowering kept-ready evicts at once', 'a remote-control change re-applies'.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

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

const { useKeptTerminals } = await import('../useKeptTerminals');

beforeEach(() => {
  s.setKeptReady.mockClear();
  s.useSettings.setState({ terminalsKeptReady: 5 });
  s.useRuntime.setState({ remoteControlStates: {}, taskActivity: {} });
});
afterEach(() => unmountAll());

const lastRemote = () => s.setKeptReady.mock.calls.at(-1)![1] as (id: string) => boolean;

describe('useKeptTerminals', () => {
  it('applies the setting at mount', () => {
    renderHook(() => useKeptTerminals());
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
    expect(s.setKeptReady.mock.calls[0]![0]).toBe(5);
  });

  it('lowering kept-ready applies the new count at once', () => {
    renderHook(() => useKeptTerminals());
    s.useSettings.setState({ terminalsKeptReady: 2 });
    expect(s.setKeptReady).toHaveBeenLastCalledWith(2, expect.any(Function));
  });

  it('a remote-control change re-applies, and the check reads the live states', () => {
    renderHook(() => useKeptTerminals());
    s.useRuntime.setState({ remoteControlStates: { t1: { on: true } } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(2);
    expect(lastRemote()('t1')).toBe(true);
    expect(lastRemote()('t2')).toBe(false);
  });

  it('other runtime changes do not re-apply', () => {
    renderHook(() => useKeptTerminals());
    s.useRuntime.setState({ taskActivity: { t1: {} } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });

  it('unmount stops following remote control', () => {
    const h = renderHook(() => useKeptTerminals());
    h.unmount();
    s.useRuntime.setState({ remoteControlStates: { t1: {} } });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });
});
