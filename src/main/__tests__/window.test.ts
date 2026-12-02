import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { createLinkOpener } from '@main/utils/linkOpener';
import { linkOpenerDeps } from '../linkOpenerDeps';
import { createWindow } from '../window';

// Tests never reach the OS: Electron's shell records, and the window is a fake
// that keeps its open handler and what it sends its page.
const m = vi.hoisted(() => ({ opened: [] as string[], sent: [] as unknown[][] }));
vi.mock('electron', () => {
  class FakeWindow {
    webContents = {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      send: (...args: unknown[]) => void m.sent.push(args),
    };
    isDestroyed = () => false;
    on = vi.fn();
    once = vi.fn();
    setMenu = vi.fn();
    setTitle = vi.fn();
    loadURL = vi.fn(async () => {});
    loadFile = vi.fn(async () => {});
  }
  return {
    BrowserWindow: FakeWindow,
    shell: { openExternal: async (url: string) => void m.opened.push(url) },
    app: { isPackaged: true, getApplicationNameForProtocol: () => '' },
  };
});
vi.mock('@main/wizard', () => ({ wizardHost: () => ({ handleRendererReload: async () => {} }) }));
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
