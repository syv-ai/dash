import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mocks = vi.hoisted(() => ({
  buildSourceCommand: vi.fn(),
  getCloneMethod: vi.fn(),
  broadcast: vi.fn(),
  expandUserPath: vi.fn(),
  startScaffold: vi.fn(),
  writeScaffold: vi.fn(),
  resizeScaffold: vi.fn(),
  killScaffold: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git/cloneMethods', () => ({
  buildSourceCommand: mocks.buildSourceCommand,
}));
vi.mock('@shared/cloneMethods', () => ({
  getCloneMethod: mocks.getCloneMethod,
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: mocks.broadcast }));
vi.mock('@main/services/projects/projectSourcePaths', async (actual) => ({
  ...(await actual<object>()),
  expandUserPath: mocks.expandUserPath,
}));
vi.mock('@main/services/projects/ScaffoldService', () => ({
  startScaffold: mocks.startScaffold,
  writeScaffold: mocks.writeScaffold,
  resizeScaffold: mocks.resizeScaffold,
  killScaffold: mocks.killScaffold,
}));

import { ipcMain } from 'electron';
import { registerScaffoldIpc } from '../scaffoldIpc';

const send = (channel: string, raw: unknown): void => {
  const call = vi.mocked(ipcMain.on).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  call[1]({} as Electron.IpcMainEvent, raw);
};

describe('scaffoldIpc contract', () => {
  let tmp: string;

  beforeAll(() => registerScaffoldIpc());

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-scaffold-')));
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.expandUserPath.mockImplementation((p: string) => p);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.mocked(console.error).mockRestore();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('scaffold:start rejects a malformed argument', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => send('scaffold:start', null)).not.toThrow();
    send('scaffold:start', { methodId: 'cookiecutter' });
    expect(mocks.getCloneMethod).not.toHaveBeenCalled();
    expect(mocks.startScaffold).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('scaffold:start drops a method Dash does not know', () => {
    mocks.getCloneMethod.mockReturnValue(undefined);
    send('scaffold:start', {
      sessionId: 's1',
      methodId: 'nope',
      url: 'https://github.com/o/tpl',
      parentDir: tmp,
      cols: 80,
      rows: 24,
    });
    expect(mocks.getCloneMethod).toHaveBeenCalledWith('nope');
    expect(mocks.startScaffold).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('scaffold:start delegates to startScaffold', () => {
    const url = 'https://github.com/o/tpl';
    const built = { command: ['cookiecutter', url], cwd: tmp, detect: 'diff', dest: undefined };
    mocks.getCloneMethod.mockReturnValue({ id: 'cookiecutter', interactive: true });
    mocks.buildSourceCommand.mockReturnValue(built);
    send('scaffold:start', {
      sessionId: 's1',
      methodId: 'cookiecutter',
      url,
      parentDir: tmp,
      cols: 80,
      rows: 24,
    });
    expect(mocks.getCloneMethod).toHaveBeenCalledWith('cookiecutter');
    expect(mocks.buildSourceCommand).toHaveBeenCalledWith('cookiecutter', {
      url,
      parentDir: tmp,
      name: 'tpl',
    });
    expect(mocks.startScaffold).toHaveBeenCalledWith({
      sessionId: 's1',
      command: built.command,
      cwd: built.cwd,
      detect: built.detect,
      dest: built.dest,
      cols: 80,
      rows: 24,
    });
  });

  it('scaffold:input rejects a malformed argument', () => {
    send('scaffold:input', { sessionId: 's1', data: 5 });
    expect(mocks.writeScaffold).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('dropping scaffold:input'));
  });

  it('scaffold:input delegates to writeScaffold', () => {
    send('scaffold:input', { sessionId: 's1', data: 'y\n' });
    expect(mocks.writeScaffold).toHaveBeenCalledWith('s1', 'y\n');
  });

  it('scaffold:resize rejects a malformed argument', () => {
    send('scaffold:resize', { sessionId: 's1', cols: '80', rows: 24 });
    expect(mocks.resizeScaffold).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('dropping scaffold:resize'));
  });

  it('scaffold:resize delegates to resizeScaffold', () => {
    send('scaffold:resize', { sessionId: 's1', cols: 100, rows: 30 });
    expect(mocks.resizeScaffold).toHaveBeenCalledWith('s1', 100, 30);
  });

  it('scaffold:kill rejects a malformed argument', () => {
    send('scaffold:kill', {});
    expect(mocks.killScaffold).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('dropping scaffold:kill'));
  });

  it('scaffold:kill delegates to killScaffold', () => {
    send('scaffold:kill', { sessionId: 's1' });
    expect(mocks.killScaffold).toHaveBeenCalledWith('s1');
  });
});
