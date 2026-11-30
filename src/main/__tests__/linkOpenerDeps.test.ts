import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLinkOpener } from '@main/utils/linkOpener';
import { linkOpenerDeps } from '../linkOpenerDeps';

// Tests never reach the OS: Electron's shell and app are fakes that record.
const shellCalls = vi.hoisted(() => [] as [string, string][]);
const fakeApp = vi.hoisted(() => ({
  isPackaged: false,
  getApplicationNameForProtocol: (_protocol: string) => '',
}));
vi.mock('electron', () => ({
  shell: {
    openExternal: async (url: string) => void shellCalls.push(['openExternal', url]),
    openPath: async (p: string) => (shellCalls.push(['openPath', p]), ''),
    showItemInFolder: (p: string) => void shellCalls.push(['showItemInFolder', p]),
  },
  app: fakeApp,
}));

let tmp: string;
let root: string;
let outside: string;

beforeEach(() => {
  // Not resolved here: on macOS the temp dir sits behind the /var → /private/var link.
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-links-'));
  root = path.join(tmp, 'task');
  outside = path.join(tmp, 'outside');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(root, 'link'));
  shellCalls.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fakeApp.isPackaged = false;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const opener = () =>
  createLinkOpener(
    linkOpenerDeps({
      getTask: (taskId) => (taskId === 't1' ? { path: root } : undefined),
      forward: () => {},
    }),
  );

describe('linkOpenerDeps', () => {
  it("roots a task's links at its path from the DB, and an unknown task at none", () => {
    const { taskRoot } = linkOpenerDeps({
      getTask: (taskId) => (taskId === 't1' ? { path: '/p/t1' } : undefined),
      forward: () => {},
    });
    expect(taskRoot('t1')).toBe('/p/t1');
    expect(taskRoot('nope')).toBeUndefined();
  });

  it('resolves through the native realpath, a missing file by its nearest existing ancestor', () => {
    // Native resolution is a contract (D170) macOS can't show: only it turns a mapped Windows drive into UNC.
    const native = vi.spyOn(fs.realpathSync, 'native');
    const { realpath } = linkOpenerDeps({ getTask: () => undefined, forward: () => {} });
    expect(realpath(path.join(root, 'link', 'missing', 'a.pdf'))).toBe(
      path.join(fs.realpathSync.native(outside), 'missing', 'a.pdf'),
    );
    expect(native).toHaveBeenCalled();
  });

  it('sends a file in the task to Dash, through the temp dir’s own links', async () => {
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), '');
    const url = `${pathToFileURL(path.join(root, 'src', 'a.ts')).href}#L3`;
    await expect(opener().open({ url, taskId: 't1' })).resolves.toEqual({
      status: 'inDash',
      taskId: 't1',
      path: path.join('src', 'a.ts'),
      line: 3,
    });
  });

  it('treats a symlink out of the task as the outside file it leads to', async () => {
    fs.writeFileSync(path.join(outside, 'r.pdf'), '');
    const url = pathToFileURL(path.join(root, 'link', 'r.pdf')).href;
    await expect(opener().open({ url, taskId: 't1' })).resolves.toMatchObject({
      status: 'confirm',
      ask: { kind: 'file', path: fs.realpathSync.native(path.join(outside, 'r.pdf')) },
    });
    expect(shellCalls).toEqual([]);
  });

  it('refuses as changed when a file becomes a symlink to an executable before the confirm', async () => {
    const pdf = path.join(outside, 'r.pdf');
    fs.writeFileSync(pdf, '');
    fs.writeFileSync(path.join(outside, 'x.command'), '');
    const links = opener();
    const outcome = await links.open({ url: pathToFileURL(pdf).href });
    if (outcome.status !== 'confirm') throw new Error(`expected a confirm, got ${outcome.status}`);
    expect(outcome.ask).toMatchObject({ action: 'open' });
    fs.rmSync(pdf);
    fs.symlinkSync(path.join(outside, 'x.command'), pdf);
    await expect(links.confirm({ ticket: outcome.ticket })).resolves.toEqual({
      status: 'refused',
      reason: 'changed',
    });
    expect(shellCalls).toEqual([]);
  });

  it('shows, never opens, a remembered type that is a symlink to an executable', async () => {
    fs.writeFileSync(path.join(outside, 'x.command'), '');
    fs.symlinkSync(path.join(outside, 'x.command'), path.join(outside, 'r.pdf'));
    const links = opener();
    links.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    const outcome = await links.open({ url: pathToFileURL(path.join(outside, 'r.pdf')).href });
    if (outcome.status !== 'confirm') throw new Error(`expected a confirm, got ${outcome.status}`);
    expect(outcome.ask).toMatchObject({ action: 'reveal' });
    await links.confirm({ ticket: outcome.ticket });
    expect(shellCalls).toEqual([
      ['showItemInFolder', fs.realpathSync.native(path.join(outside, 'x.command'))],
    ]);
  });
});

describe('DASH_LINKS_DRY_RUN', () => {
  const smokeLinks = async () => {
    const links = opener();
    links.setSettings({ schemes: ['dash-smoke'], alwaysOpenSchemes: ['dash-smoke'] });
    return [
      await links.open({ url: 'https://example.com/' }),
      await links.open({ url: 'dash-smoke://x' }),
    ];
  };

  it('in a dev build, opens nothing and names an app for dash-smoke:', async () => {
    vi.stubEnv('DASH_LINKS_DRY_RUN', '1');
    expect(await smokeLinks()).toEqual([{ status: 'opened' }, { status: 'opened' }]);
    expect(shellCalls).toEqual([]);
  });

  it('a packaged build ignores it: its links reach the OS', async () => {
    vi.stubEnv('DASH_LINKS_DRY_RUN', '1');
    fakeApp.isPackaged = true;
    expect(await smokeLinks()).toEqual([
      { status: 'opened' },
      { status: 'noHandler', scheme: 'dash-smoke' },
    ]);
    expect(shellCalls).toEqual([['openExternal', 'https://example.com/']]);
  });
});
