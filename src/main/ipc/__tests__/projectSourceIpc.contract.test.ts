import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  buildSourceCommand: vi.fn(),
  getCloneMethod: vi.fn(),
  broadcast: vi.fn(),
  getProjects: vi.fn(),
  expandUserPath: vi.fn(),
  inspectPath: vi.fn(),
  startScaffold: vi.fn(),
  writeScaffold: vi.fn(),
  resizeScaffold: vi.fn(),
  killScaffold: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('child_process', () => ({ execFile: mocks.execFile }));
vi.mock('@main/services/git/cloneMethods', () => ({
  buildSourceCommand: mocks.buildSourceCommand,
}));
vi.mock('@shared/cloneMethods', () => ({
  getCloneMethod: mocks.getCloneMethod,
}));
vi.mock('../../utils/broadcast', () => ({ broadcast: mocks.broadcast }));
vi.mock('@main/db/DatabaseService', () => ({
  DatabaseService: { getProjects: mocks.getProjects },
}));
vi.mock('@main/services/projects/projectSourcePaths', () => ({
  expandUserPath: mocks.expandUserPath,
  inspectPath: mocks.inspectPath,
}));
vi.mock('@main/services/projects/ScaffoldService', () => ({
  startScaffold: mocks.startScaffold,
  writeScaffold: mocks.writeScaffold,
  resizeScaffold: mocks.resizeScaffold,
  killScaffold: mocks.killScaffold,
}));

import { ipcMain } from 'electron';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { registerProjectSourceIpc } from '../projectSourceIpc';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);
const sink = { failure: vi.fn(), exception: vi.fn() };

const invoke = (channel: string, raw: unknown): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, raw));
};

const send = (channel: string, raw: unknown): void => {
  const call = vi.mocked(ipcMain.on).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  call[1]({} as Electron.IpcMainEvent, raw);
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };

describe('projectSourceIpc contract', () => {
  let tmp: string;

  beforeAll(() => {
    // As main does (ipc/index.ts): every handler reports to the sink.
    instrumentIpcHandlers(ipcMain, sink);
    registerProjectSourceIpc();
  });

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-projsrc-')));
    for (const fn of [...Object.values(mocks), ...Object.values(sink)]) fn.mockReset();
    mocks.expandUserPath.mockImplementation((p: string) => p);
    // promisify(execFile) on a plain fn resolves with the callback's single value.
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: Error | null, out: object) => void;
      cb(null, { stdout: '', stderr: '' });
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.mocked(console.error).mockRestore();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('project:inspectPath rejects a malformed argument', async () => {
    expect(await invoke('project:inspectPath', '')).toEqual(validation);
    expect(mocks.inspectPath).not.toHaveBeenCalled();
  });

  it('project:inspectPath delegates to inspectPath', async () => {
    const projects = [{ path: '/repos/a' }];
    mocks.getProjects.mockReturnValue(projects);
    mocks.inspectPath.mockReturnValue({ kind: 'repo' });
    expect(await invoke('project:inspectPath', '/repos/a')).toEqual({
      success: true,
      data: { kind: 'repo' },
    });
    expect(mocks.inspectPath).toHaveBeenCalledWith('/repos/a', projects);
  });

  it('project:clone rejects a malformed argument', async () => {
    expect(await invoke('project:clone', { url: 1, parentDir: tmp })).toEqual(validation);
    expect(mocks.execFile).not.toHaveBeenCalled();
  });

  it('project:clone delegates to buildSourceCommand', async () => {
    const url = 'https://github.com/o/repo.git';
    mocks.buildSourceCommand.mockReturnValue({ command: ['git', 'clone', url, 'dest'] });
    expect(await invoke('project:clone', { url, parentDir: tmp })).toEqual({
      success: true,
      data: { path: path.join(tmp, 'repo'), name: 'repo' },
    });
    expect(mocks.expandUserPath).toHaveBeenCalledWith(tmp);
    expect(mocks.buildSourceCommand).toHaveBeenCalledWith('git', {
      url,
      parentDir: tmp,
      name: 'repo',
    });
    expect(mocks.execFile).toHaveBeenCalledWith(
      'git',
      ['clone', url, 'dest'],
      expect.objectContaining({
        timeout: 120000,
        maxBuffer: 10 * 1024 * 1024,
        env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0' }),
      }),
      expect.any(Function),
    );
  });

  it("project:clone answers a failed clone as git's reason, its credentials kept from every sink", async () => {
    const url = 'https://me:s3cr3t!x@dev.azure.com/o/p/_git/r';
    mocks.buildSourceCommand.mockReturnValue({ command: ['git', 'clone', url, 'dest'] });
    const stderr = `Cloning into 'dest'...\nfatal: Authentication failed for '${url}/'\n`;
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: Error) => void;
      cb(Object.assign(new Error(`Command failed: git clone ${url} dest\n${stderr}`), { stderr }));
    });
    const answer = await invoke('project:clone', { url, parentDir: tmp });
    expect(answer).toEqual({
      success: false,
      code: 'REMOTE',
      error:
        "Could not clone: Git couldn't sign in to dev.azure.com. Sign in with your Git credential manager.",
    });
    expect(sink.exception).not.toHaveBeenCalled();
    expect(sink.failure).toHaveBeenCalledWith(expect.any(String), 'REMOTE');
  });

  it('project:createEmpty rejects a malformed argument', async () => {
    expect(
      await invoke('project:createEmpty', { parentDir: tmp, name: 'x', initGit: 'yes' }),
    ).toEqual(validation);
    expect(fs.existsSync(path.join(tmp, 'x'))).toBe(false);
  });

  it('project:createEmpty delegates to expandUserPath', async () => {
    expect(
      await invoke('project:createEmpty', { parentDir: tmp, name: ' app ', initGit: true }),
    ).toEqual({ success: true, data: { path: path.join(tmp, 'app'), name: 'app' } });
    expect(mocks.expandUserPath).toHaveBeenCalledWith(tmp);
    expect(fs.existsSync(path.join(tmp, 'app'))).toBe(true);
    expect(mocks.execFile).toHaveBeenCalledWith(
      'git',
      ['init'],
      { cwd: path.join(tmp, 'app'), timeout: 30000 },
      expect.any(Function),
    );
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
