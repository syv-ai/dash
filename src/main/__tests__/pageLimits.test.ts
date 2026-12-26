import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from 'electron';

// Its graph transformed here, not inside a test's timeout.
import '../pageLimits';

const m = vi.hoisted(() => ({ schemes: vi.fn(), appendSwitch: vi.fn() }));
vi.mock('electron', () => ({
  app: { commandLine: { appendSwitch: m.appendSwitch } },
  protocol: { registerSchemesAsPrivileged: m.schemes },
  BrowserWindow: { getAllWindows: () => [] },
}));

const platform = process.platform;
const on = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value });
beforeEach(() => vi.resetModules());
afterEach(() => on(platform));

/** What `limitSession` set on a session, on `os`. */
async function limited(os: NodeJS.Platform, devUrl: string | null) {
  on(os);
  const { limitSession } = await import('../pageLimits');
  const { htmlPages } = await import('@main/services/editor');
  const session = {
    protocol: { handle: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setProxy: vi.fn(async () => {}),
  };
  await limitSession(session as unknown as Session, devUrl);
  return { session, htmlPages };
}
const bypass = async (os: NodeJS.Platform, devUrl: string | null) => {
  const { session } = await limited(os, devUrl);
  const [config] = session.setProxy.mock.calls[0] as unknown as [Electron.ProxyConfig];
  expect(config).toMatchObject({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9' });
  return config.proxyBypassRules!.split(';');
};

describe('the window’s session', () => {
  it('reaches nothing, localhost included, but Vite in a dev run', async () => {
    expect(await bypass('darwin', null)).toEqual(['<-loopback>']);
    expect(await bypass('darwin', 'http://localhost:3000')).toEqual([
      '<-loopback>',
      'localhost:3000',
    ]);
  });

  it.each(['linux', 'win32'] as const)(
    'reaches the spell checker’s dictionaries too on %s, which has none of its own',
    async (os) => {
      expect(await bypass(os, null)).toEqual(['<-loopback>', 'https://*.gvt1.com:443']);
    },
  );

  it('grants a permission to the window’s own page, and none to a frame', async () => {
    const { session } = await limited('darwin', null);
    const [request] = session.setPermissionRequestHandler.mock.calls[0]!;
    const [check] = session.setPermissionCheckHandler.mock.calls[0]!;
    for (const isMainFrame of [true, false]) {
      const answer = vi.fn();
      request(null, 'notifications', answer, { isMainFrame });
      expect(answer).toHaveBeenCalledWith(isMainFrame);
      expect(check(null, 'notifications', '', { isMainFrame })).toBe(isMainFrame);
    }
  });

  it('serves the pages, on their scheme alone', async () => {
    const { session, htmlPages } = await limited('darwin', null);
    const [scheme, answer] = session.protocol.handle.mock.calls[0]!;
    expect(scheme).toBe('dash-page');
    expect(answer({ url: htmlPages.serve('<p>hi</p>', 'a') }).status).toBe(200);
    expect(answer({ url: 'dash-page://nobody/' }).status).toBe(404);
  });
});

it('gives each page an origin of its own, and lets none look a name up ahead', async () => {
  const { declarePageScheme } = await import('../pageLimits');
  declarePageScheme();
  // Never `bypassCSP`, `corsEnabled` or `supportFetchAPI`, each a way past the page's policy.
  expect(m.schemes).toHaveBeenCalledWith([
    { scheme: 'dash-page', privileges: { standard: true, secure: true } },
  ]);
  expect(m.appendSwitch).toHaveBeenCalledWith('blink-settings', 'dnsPrefetchingEnabled=false');
});
