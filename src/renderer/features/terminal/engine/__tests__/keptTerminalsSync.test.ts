import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* The "Terminals kept ready" wiring, as the terminal module starts it. */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    setKeptReady: vi.fn(),
    useSettings: createStore(() => ({ terminalsKeptReady: 5, showTaskTokens: true })),
  };
});

vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));
vi.mock('../SessionRegistry', () => ({ sessionRegistry: { setKeptReady: s.setKeptReady } }));

const { syncKeptTerminals } = await import('../keptTerminalsSync');

const stops: Array<() => void> = [];
function boot() {
  const stop = syncKeptTerminals();
  stops.push(stop);
  return { unmount: stop };
}

beforeEach(() => {
  s.setKeptReady.mockClear();
  s.useSettings.setState({ terminalsKeptReady: 5, showTaskTokens: true });
});
afterEach(() => stops.splice(0).forEach((stop) => stop()));

describe('syncKeptTerminals', () => {
  it('applies the setting at boot', () => {
    boot();
    expect(s.setKeptReady).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('lowering kept-ready applies the new count at once', () => {
    boot();
    s.useSettings.setState({ terminalsKeptReady: 2 });
    expect(s.setKeptReady).toHaveBeenLastCalledWith(2);
  });

  it('other settings do not re-apply', () => {
    boot();
    s.useSettings.setState({ showTaskTokens: false });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });

  it('teardown stops following the setting', () => {
    boot().unmount();
    s.useSettings.setState({ terminalsKeptReady: 2 });
    expect(s.setKeptReady).toHaveBeenCalledTimes(1);
  });
});
