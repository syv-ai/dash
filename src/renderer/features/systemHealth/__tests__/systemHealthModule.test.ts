import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '@renderer/platform';
import type { MemoryAlert } from '@shared/systemHealth';

/*
 * System health's boot module: the icon setting, memory alerts as a toast
 * (held for focus), and the snapshot feed.
 */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const setSnapshot = vi.fn();
  return {
    toast: { offer: vi.fn(), warning: vi.fn() },
    track: vi.fn(),
    idle: [] as string[],
    sleepIdleTasks: vi.fn(() => 2),
    setSnapshot,
    useSystemHealthStore: { getState: () => ({ setSnapshot }) },
    useSettings: createStore(() => ({
      memoryWarning: true,
      systemHealthIcon: true,
      memoryWarningGb: 8,
    })),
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

const { systemHealthModule } = await import('../module');

const stops: Array<() => void> = [];
const unmountAll = () => stops.splice(0).forEach((stop) => stop());
function boot() {
  const stop = runInit(systemHealthModule.init);
  stops.push(stop);
  return { unmount: stop };
}

let api: {
  on: ReturnType<typeof vi.fn>;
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
    // The bus's one bridge subscription per channel.
    on: vi.fn((channel: string, cb: (x: unknown) => void) => {
      if (channel === 'systemHealth:alert') onAlert = cb;
      if (channel === 'systemHealth:snapshot') onSnap = cb;
      return () => {
        if (channel === 'systemHealth:alert') onAlert = () => {};
        if (channel === 'systemHealth:snapshot') onSnap = () => {};
      };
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

describe('systemHealthModule: the icon setting', () => {
  it('turning the icon off forgets its reading', () => {
    boot();
    expect(s.setSnapshot).not.toHaveBeenCalled();
    s.useSettings.setState({ systemHealthIcon: false });
    expect(s.setSnapshot).toHaveBeenCalledWith(null);
  });
});

describe('systemHealthModule: the snapshot feed', () => {
  it('starts with main’s last sample, unless a newer one came first', async () => {
    const answers: Array<(sample: unknown) => void> = [];
    Object.assign(api, {
      invoke: () =>
        new Promise((resolve) => answers.push((data) => resolve({ success: true, data }))),
    });
    boot();
    answers[0]!('last');
    await vi.waitFor(() => expect(s.setSnapshot.mock.calls).toEqual([['last']]));
    unmountAll();
    s.setSnapshot.mockClear();
    boot();
    api.snapshot('new');
    answers[1]!('last');
    await new Promise((r) => setTimeout(r, 0));
    expect(s.setSnapshot.mock.calls).toEqual([['new']]);
  });
});

describe('systemHealthModule: memory alerts', () => {
  it('with idle tasks, the toast offers to sleep them, and acting sleeps them and tracks it', () => {
    s.idle = ['a', 'b'];
    boot();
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
    expect(s.track).toHaveBeenCalledWith('memory_warning_acted', {
      source: 'warning',
      task_count: 2,
    });
  });

  it('with nothing idle, a lasting warning with no action', () => {
    boot();
    api.alert(alert({ reason: 'pressure' }));
    expect(s.toast.offer).not.toHaveBeenCalled();
    expect(s.toast.warning).toHaveBeenCalledWith(
      'Memory is running low',
      expect.objectContaining({ key: 'memory-warning', lasting: true }),
    );
  });

  it('in the background the toast waits for focus, showing the newest alert once', () => {
    focused = false;
    boot();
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
    boot();
    api.alert(alert());
    s.idle = ['a'];
    win.dispatchEvent(new Event('focus'));
    expect(s.toast.offer.mock.calls[0]![1]).toMatchObject({
      action: { label: 'Sleep 1 idle task' },
    });
  });

  it('teardown drops an alert still waiting for focus', () => {
    focused = false;
    const h = boot();
    api.alert(alert());
    h.unmount();
    win.dispatchEvent(new Event('focus'));
    expect(s.toast.warning).not.toHaveBeenCalled();
  });

  it('teardown drops the alert and snapshot subscriptions', () => {
    const h = boot();
    h.unmount();
    api.alert(alert());
    api.snapshot({ x: 1 });
    expect(s.toast.warning).not.toHaveBeenCalled();
    expect(s.setSnapshot).not.toHaveBeenCalled();
  });
});

describe('systemHealthModule: snapshots', () => {
  it('a health snapshot event updates the store', () => {
    boot();
    api.snapshot({ totalBytes: 1 });
    expect(s.setSnapshot).toHaveBeenCalledWith({ totalBytes: 1 });
  });
});
