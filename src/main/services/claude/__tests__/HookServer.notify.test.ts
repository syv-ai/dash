import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

type FakeWin = ReturnType<typeof fakeWin>;

const e = vi.hoisted(() => ({
  windows: [] as unknown[],
  focused: null as unknown,
  notifications: [] as { opts: unknown; click: () => void }[],
}));

// Real HTTP path through HookServer: the "task finished" desktop notification.
vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/dash-hookserver-notify-test',
    getLocale: () => 'en-US',
    focus: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => e.windows, getFocusedWindow: () => e.focused },
  Notification: class {
    static isSupported = () => true;
    private handlers = new Map<string, () => void>();
    constructor(private opts: unknown) {}
    on(event: string, fn: () => void) {
      this.handlers.set(event, fn);
    }
    show() {
      e.notifications.push({ opts: this.opts, click: () => this.handlers.get('click')?.() });
    }
  },
}));
vi.mock('@main/db/client', () => ({ getDb: () => ({}) }));

import { hookServer } from '../HookServer';
import { noopHookPorts } from '../hookPorts';

function fakeWin() {
  let destroyed = false;
  const win = {
    isDestroyed: () => destroyed,
    isFocused: () => e.focused === win,
    destroy: () => (destroyed = true),
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { send: vi.fn() },
  };
  return win;
}

let port = 0;
const stop = () =>
  fetch(`http://127.0.0.1:${port}/hook/stop?ptyId=t1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hook_event_name: 'Stop', session_id: 's' }),
  });

describe('HookServer desktop notification', () => {
  beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    hookServer.setPtyValidator(() => true);
    hookServer.connect({
      ...noopHookPorts(),
      activity: { ...noopHookPorts().activity, endTurn: () => true },
    });
    port = await hookServer.start();
  });
  afterAll(() => {
    hookServer.setDesktopNotification({ enabled: false });
    hookServer.connect(noopHookPorts());
    return hookServer.stop();
  });
  beforeEach(() => {
    e.windows = [];
    e.focused = null;
    e.notifications = [];
    hookServer.setDesktopNotification({ enabled: true });
  });

  it('a click focuses the task in the window open at click time, not the one open at the hook', async () => {
    const before: FakeWin = fakeWin();
    e.windows = [before];
    await stop();
    expect(e.notifications).toHaveLength(1);

    // The window closed and the Dock reopened a new one (macOS).
    before.destroy();
    const after: FakeWin = fakeWin();
    e.windows = [before, after];
    e.notifications[0]!.click();

    expect(after.show).toHaveBeenCalled();
    expect(after.focus).toHaveBeenCalled();
    expect(after.webContents.send).toHaveBeenCalledWith(
      'app:focusTask',
      expect.objectContaining({ taskId: 't1' }),
    );
    expect(before.webContents.send).not.toHaveBeenCalled();
  });

  it('stays quiet while Dash has focus', async () => {
    const win = fakeWin();
    e.windows = [win];
    e.focused = win;
    await stop();
    expect(e.notifications).toHaveLength(0);
  });
});
