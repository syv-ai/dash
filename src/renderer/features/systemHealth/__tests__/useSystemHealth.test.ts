import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { MemoryAlert } from '@shared/systemHealth';

/*
 * System health in the renderer (P7.6 moves it to systemHealth/module):
 * settings pushed to main, memory alerts as a toast (held for focus), and
 * the snapshot feed.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  const setSnapshot = vi.fn();
  return {
    toast: { offer: vi.fn(), warning: vi.fn() },
    track: vi.fn(),
    idle: [] as string[],
    sleepIdleTasks: vi.fn(() => 2),
    setSnapshot,
    useSystemHealthStore: { getState: () => ({ setSnapshot }) },
    useSettings: harnessedStore(
      createStore(() => ({ memoryWarning: true, systemHealthIcon: true, memoryWarningGb: 8 })),
    ),
  };
});

vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));
vi.mock('../systemHealthStore', () => ({
  useSystemHealthStore: s.useSystemHealthStore,
  idleTasksNow: () => s.idle,
  sleepIdleTasks: s.sleepIdleTasks,
}));
vi.mock('@renderer/platform/toast', () => ({ toast: s.toast }));
vi.mock('@renderer/platform/telemetry', () => ({ track: s.track }));

const { useSystemHealth } = await import('../useSystemHealth');

let api: {
  systemHealthConfigure: ReturnType<typeof vi.fn>;
  onMemoryAlert: ReturnType<typeof vi.fn>;
  onSystemHealthSnapshot: ReturnType<typeof vi.fn>;
  alert(a: MemoryAlert): void;
  snapshot(x: unknown): void;
};
let win: EventTarget;
let focused = true;

const alert = (over: Partial<MemoryAlert> = {}): MemoryAlert => ({
  reason: 'threshold',
  totalBytes: 9 * 1024 ** 3,
  thresholdBytes: 8 * 1024 ** 3,
  pressure: null,
  topTasks: [],
  ...over,
});

beforeEach(() => {
  let onAlert: (a: MemoryAlert) => void = () => {};
  let onSnap: (x: unknown) => void = () => {};
  api = {
    systemHealthConfigure: vi.fn(),
    onMemoryAlert: vi.fn((cb) => {
      onAlert = cb;
      return () => (onAlert = () => {});
    }),
    onSystemHealthSnapshot: vi.fn((cb) => {
      onSnap = cb;
      return () => (onSnap = () => {});
    }),
    alert: (a) => onAlert(a),
    snapshot: (x) => onSnap(x),
  };
  win = Object.assign(new EventTarget(), { electronAPI: api });
  (globalThis as unknown as { window: unknown }).window = win;
  focused = true;
  vi.stubGlobal('document', { hasFocus: () => focused });
  s.idle = [];
  s.toast.offer.mockClear();
  s.toast.warning.mockClear();
  s.setSnapshot.mockClear();
  s.useSettings.setState({ memoryWarning: true, systemHealthIcon: true, memoryWarningGb: 8 });
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('useSystemHealth: settings to main', () => {
  it('pushes the settings at mount and on each change', () => {
    const h = renderHook(() => useSystemHealth());
    expect(api.systemHealthConfigure).toHaveBeenCalledWith({
      alerts: true,
      indicator: true,
      thresholdGb: 8,
    });
    s.useSettings.setState({ memoryWarningGb: 12 });
    h.rerender();
    expect(api.systemHealthConfigure).toHaveBeenLastCalledWith({
      alerts: true,
      indicator: true,
      thresholdGb: 12,
    });
    expect(api.systemHealthConfigure).toHaveBeenCalledTimes(2);
  });

  it('an unchanged render pushes nothing', () => {
    const h = renderHook(() => useSystemHealth());
    h.rerender();
    expect(api.systemHealthConfigure).toHaveBeenCalledTimes(1);
  });

  it('turning the icon off forgets its reading', () => {
    renderHook(() => useSystemHealth());
    expect(s.setSnapshot).not.toHaveBeenCalled();
    s.useSettings.setState({ systemHealthIcon: false });
    expect(s.setSnapshot).toHaveBeenCalledWith(null);
  });
});

describe('useSystemHealth: memory alerts', () => {
  it('with idle tasks, the toast offers to sleep them, and acting sleeps them and tracks it', () => {
    s.idle = ['a', 'b'];
    renderHook(() => useSystemHealth());
    api.alert(alert());
    expect(s.toast.offer).toHaveBeenCalledTimes(1);
    const [title, opts] = s.toast.offer.mock.calls[0]! as [
      string,
      { key: string; action: { label: string; onClick: () => void } },
    ];
    expect(title).toBe('Dash is using 9 GB');
    expect(opts.key).toBe('memory-warning');
    expect(opts.action.label).toBe('Sleep 2 idle tasks');
    opts.action.onClick();
    expect(s.sleepIdleTasks).toHaveBeenCalled();
    expect(s.track).toHaveBeenCalledWith('memory_warning_acted', { task_count: 2 });
  });

  it('with nothing idle, a lasting warning with no action', () => {
    renderHook(() => useSystemHealth());
    api.alert(alert({ reason: 'pressure' }));
    expect(s.toast.offer).not.toHaveBeenCalled();
    expect(s.toast.warning).toHaveBeenCalledWith(
      'Memory is running low',
      expect.objectContaining({ key: 'memory-warning', lasting: true }),
    );
  });

  it('in the background the toast waits for focus, showing the newest alert once', () => {
    focused = false;
    renderHook(() => useSystemHealth());
    api.alert(alert({ totalBytes: 9 * 1024 ** 3 }));
    api.alert(alert({ totalBytes: 10 * 1024 ** 3 }));
    expect(s.toast.warning).not.toHaveBeenCalled();
    win.dispatchEvent(new Event('focus'));
    win.dispatchEvent(new Event('focus'));
    expect(s.toast.warning).toHaveBeenCalledTimes(1);
    expect(s.toast.warning.mock.calls[0]![0]).toBe('Dash is using 10 GB');
  });

  it('the idle count is read when the toast shows, not when the alert came', () => {
    focused = false;
    renderHook(() => useSystemHealth());
    api.alert(alert());
    s.idle = ['a'];
    win.dispatchEvent(new Event('focus'));
    expect(s.toast.offer.mock.calls[0]![1]).toMatchObject({
      action: { label: 'Sleep 1 idle task' },
    });
  });

  it('unmount drops the alert and snapshot subscriptions', () => {
    const h = renderHook(() => useSystemHealth());
    h.unmount();
    api.alert(alert());
    api.snapshot({ x: 1 });
    expect(s.toast.warning).not.toHaveBeenCalled();
    expect(s.setSnapshot).not.toHaveBeenCalled();
  });
});

describe('useSystemHealth: snapshots', () => {
  it('a health snapshot event updates the store', () => {
    renderHook(() => useSystemHealth());
    api.snapshot({ totalBytes: 1 });
    expect(s.setSnapshot).toHaveBeenCalledWith({ totalBytes: 1 });
  });
});
