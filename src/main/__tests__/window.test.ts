import type { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  let nextId = 1;
  class FakeWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      id: nextId++,
      setWindowOpenHandler: vi.fn(),
      send: (...args: unknown[]) => void m.sent.push(args),
    });
    isDestroyed = () => false;
    once = vi.fn();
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
