import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { createLinkOpener } from '@main/utils/linkOpener';
import { linkOpenerDeps } from '../linkOpenerDeps';
import { createWindow } from '../window';

// Tests never reach the OS: Electron's shell records, and the window is a fake
// that keeps its open handler and what it sends its page.
const m = vi.hoisted(() => ({
  opened: [] as string[],
  sent: [] as unknown[][],
  /** What the page's lifecycle did, in order: `<what>:<web contents id>`. */
  lifecycle: [] as string[],
  followed: [] as unknown[],
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  let nextId = 1;
  class FakeWindow extends EventEmitter {
    constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
      super();
    }
    webContents = Object.assign(new EventEmitter(), {
      id: nextId++,
      setWindowOpenHandler: vi.fn(),
      setWebRTCIPHandlingPolicy: vi.fn(),
      getURL: () => 'file:///app/index.html',
      send: (...args: unknown[]) => void m.sent.push(args),
      mainFrame: { executeJavaScript: vi.fn() },
    });
    isDestroyed = () => false;
    isVisible = vi.fn(() => false);
    getBounds = () => this.options;
    getContentBounds = () => this.options;
    setSize = vi.fn();
    show = vi.fn();
    setMenu = vi.fn();
    setTitle = vi.fn();
    loadURL = vi.fn(async () => {});
    loadFile = vi.fn(async () => {});
  }
  return {
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    },
    shell: { openExternal: async (url: string) => void m.opened.push(url) },
    app: { isPackaged: true, getApplicationNameForProtocol: () => '' },
  };
});
vi.mock('@main/wizard', () => ({
  wizardHost: () => ({ handleRendererReload: async () => void m.lifecycle.push('wizards') }),
}));
vi.mock('@main/services/session', () => ({
  ptyRegistry: {
    killByOwner: (page: { id: number }) => void m.lifecycle.push(`kill:${page.id}`),
    releasePage: (page: { id: number }) => void m.lifecycle.push(`release:${page.id}`),
  },
}));
vi.mock('@main/services/editor', async (original) => ({
  ...(await original<typeof import('@main/services/editor')>()),
  pageGuard: { follow: (page: unknown) => void m.followed.push(page) },
}));
vi.mock('../zoom', () => ({ applyZoom: () => {} }));

type OpenHandler = (details: { url: string }) => { action: string };

/** The window's new-window handler, over the opener main builds. */
function openHandler(): OpenHandler {
  const win = createWindow(createLinkOpener(linkOpenerDeps({ getTask: () => undefined })));
  const set = vi.mocked((win as unknown as BrowserWindow).webContents.setWindowOpenHandler);
  return set.mock.calls[0]![0] as unknown as OpenHandler;
}

beforeEach(() => {
  m.opened.length = 0;
  m.sent.length = 0;
  m.lifecycle.length = 0;
});

describe('a window.open from the page', () => {
  it('opens a web link through the link opener, in no window of its own', async () => {
    expect(openHandler()({ url: 'https://example.com/a' })).toEqual({ action: 'deny' });
    await vi.waitFor(() => expect(m.opened).toEqual(['https://example.com/a']));
    expect(m.sent).toEqual([]);
  });

  it("hands any other link back to the page's link flow as links:incoming", () => {
    expect(openHandler()({ url: 'slack://open' })).toEqual({ action: 'deny' });
    expect(m.sent).toEqual([['links:incoming', { url: 'slack://open' }]]);
    expect(m.opened).toEqual([]);
  });
});

describe("the page's lifecycle", () => {
  /** A window as boot and a Dock reopen both make it. */
  const open = () =>
    createWindow(
      createLinkOpener(linkOpenerDeps({ getTask: () => undefined })),
    ) as unknown as EventEmitter & { webContents: EventEmitter & { id: number } };

  it('is wired on every window, a Dock reopen as much as the first', () => {
    for (const win of [open(), open()]) {
      const page = win.webContents;
      m.lifecycle.length = 0;
      for (const end of ['did-navigate', 'render-process-gone', 'destroyed']) page.emit(end);
      win.emit('close');
      expect(m.lifecycle).toEqual([
        ...Array.from({ length: 3 }, () => [`release:${page.id}`, 'wizards']).flat(),
        `kill:${page.id}`,
      ]);
    }
  });
});

describe('the first show on Wayland', () => {
  beforeEach(() => void vi.stubEnv('XDG_SESSION_TYPE', 'wayland'));
  afterEach(() => void vi.unstubAllEnvs());

  const open = () => createWindow(createLinkOpener(linkOpenerDeps({ getTask: () => undefined })));

  it("fits the display at the desktop's text scale, which only the page sees", async () => {
    const win = open();
    vi.mocked(win.webContents.mainFrame.executeJavaScript).mockResolvedValue(1440 * 1.25);
    win.emit('ready-to-show');
    await vi.waitFor(() => expect(win.show).toHaveBeenCalled());
    expect(win.setSize).toHaveBeenCalledWith(1152, 672);
  });

  it('leaves the size of a window a second launch has already shown', async () => {
    const win = open();
    vi.mocked(win.isVisible).mockReturnValue(true);
    vi.mocked(win.webContents.mainFrame.executeJavaScript).mockResolvedValue(1440 * 2);
    win.emit('ready-to-show');
    await vi.waitFor(() => expect(win.show).toHaveBeenCalled());
    expect(win.setSize).not.toHaveBeenCalled();
  });

  it('still comes when the page does not answer', async () => {
    const win = open();
    vi.mocked(win.webContents.mainFrame.executeJavaScript).mockRejectedValue(new Error('gone'));
    win.emit('ready-to-show');
    await vi.waitFor(() => expect(win.show).toHaveBeenCalled());
  });
});

describe('a frame about to navigate', () => {
  /** Whether the window lets `initiator` move a frame that shows page `one` to `url`. */
  const allowed = (url: string, initiator: { parent: unknown } | null) => {
    const win = createWindow(
      createLinkOpener(linkOpenerDeps({ getTask: () => undefined })),
    ) as unknown as { webContents: EventEmitter };
    const preventDefault = vi.fn();
    const frame = { url: 'dash-page://one/', parent: {} };
    win.webContents.emit('will-frame-navigate', {
      url,
      isMainFrame: false,
      frame,
      initiator,
      preventDefault,
    });
    return preventDefault.mock.calls.length === 0;
  };

  it('goes to another page only when the window moves it, not the page or nobody known', () => {
    expect(allowed('dash-page://two/', { parent: null })).toBe(true);
    expect(allowed('dash-page://two/', { parent: {} })).toBe(false);
    expect(allowed('dash-page://two/', null)).toBe(false);
    expect(allowed('dash-page://one/', { parent: {} })).toBe(true);
  });
});

describe('what a preview’s page could do to the window', () => {
  const win = () =>
    createWindow(
      createLinkOpener(linkOpenerDeps({ getTask: () => undefined })),
    ) as unknown as BrowserWindow & { options: Electron.BrowserWindowConstructorOptions };

  it('is closed: WebRTC past the proxy, and taking the focus unasked', () => {
    const { webContents, options } = win();
    expect(webContents.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp');
    expect(options.webPreferences!.enableBlinkFeatures).toBe('BlockingFocusWithoutUserActivation');
  });

  it('is watched for a flood, on every window', () => {
    m.followed.length = 0;
    const pages = [win(), win()].map(({ webContents }) => webContents);
    expect(m.followed).toEqual(pages);
  });
});
