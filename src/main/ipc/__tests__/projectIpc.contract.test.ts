import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  gitInit: vi.fn(),
  buildSourceCommand: vi.fn(),
  getListedProjects: vi.fn(),
  saveProject: vi.fn(),
  capture: vi.fn(),
  deleteProject: vi.fn(),
  archiveProject: vi.fn(),
  restoreProject: vi.fn(),
  expandUserPath: vi.fn(),
  inspectPath: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('child_process', () => ({ execFile: mocks.execFile }));
vi.mock('@main/services/git/cloneMethods', () => ({
  buildSourceCommand: mocks.buildSourceCommand,
}));
vi.mock('@main/services/git/gitRepo', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  initGitRepo: mocks.gitInit,
}));
vi.mock('@main/db/DatabaseService', () => ({
  databaseService: { getListedProjects: mocks.getListedProjects, saveProject: mocks.saveProject },
}));
vi.mock('@main/services/telemetry/TelemetryService', () => ({
  telemetryService: { capture: mocks.capture },
}));
vi.mock('@main/services/tasks/taskLifecycle', () => ({
  deleteProject: mocks.deleteProject,
  archiveProject: mocks.archiveProject,
  restoreProject: mocks.restoreProject,
}));
vi.mock('@main/services/projects/projectSourcePaths', async (actual) => ({
  ...(await actual<object>()),
  expandUserPath: mocks.expandUserPath,
  inspectPath: mocks.inspectPath,
}));

import { ipcMain } from 'electron';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { registerProjectIpc } from '../projectIpc';

/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);
const sink = { failure: vi.fn(), exception: vi.fn() };

const invoke = (channel: string, ...raw: unknown[]): Promise<unknown> => {
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...raw));
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };

describe('projectIpc contract', () => {
  let tmp: string;

  beforeAll(() => {
    // As main does (ipc/index.ts): every handler reports to the sink.
    instrumentIpcHandlers(ipcMain, sink);
    registerProjectIpc();
  });

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-projsrc-')));
    for (const fn of [...Object.values(mocks), ...Object.values(sink)]) fn.mockReset();
    mocks.expandUserPath.mockImplementation((p: string) => p);
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: null, stdout: string, stderr: string) => void;
      cb(null, '', '');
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
    mocks.getListedProjects.mockReturnValue(projects);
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
      expect.objectContaining({ cwd: tmp, timeout: 120_000 }),
      expect.any(Function),
    );
  });

  it("project:clone answers a failed clone as git's reason, its credentials kept from every sink", async () => {
    const url = 'https://me:s3cr3t!x@dev.azure.com/o/p/_git/r';
    mocks.buildSourceCommand.mockReturnValue({ command: ['git', 'clone', url, 'dest'] });
    const stderr = `Cloning into 'dest'...\nfatal: Authentication failed for '${url}/'\n`;
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: Error, stdout: string, stderr: string) => void;
      const message = `Command failed: git clone ${url} dest\n${stderr}`;
      queueMicrotask(() => cb(Object.assign(new Error(message), { code: 128 }), '', stderr));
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

  it('project:createEmpty delegates to expandUserPath and initGitRepo', async () => {
    expect(
      await invoke('project:createEmpty', { parentDir: tmp, name: ' app ', initGit: true }),
    ).toEqual({ success: true, data: { path: path.join(tmp, 'app'), name: 'app' } });
    expect(mocks.expandUserPath).toHaveBeenCalledWith(tmp);
    expect(fs.existsSync(path.join(tmp, 'app'))).toBe(true);
    expect(mocks.gitInit).toHaveBeenCalledWith(path.join(tmp, 'app'));
  });

  it('project:save counts a project without an id as added', async () => {
    mocks.saveProject.mockReturnValue({ id: 'p1' });
    expect(await invoke('project:save', { name: 'n', path: '/p' })).toEqual({
      success: true,
      data: { id: 'p1' },
    });
    expect(mocks.capture).toHaveBeenCalledWith('project_added', { source: 'ui' });
    await invoke('project:save', { id: 'p1', name: 'n', path: '/p' });
    expect(mocks.capture).toHaveBeenCalledOnce();
  });

  it('project:archive and project:restore hand the project to the task lifecycle', async () => {
    mocks.archiveProject.mockResolvedValue(undefined);
    expect(await invoke('project:archive', 'p1')).toEqual({ success: true });
    expect(mocks.archiveProject).toHaveBeenCalledWith('p1');
    expect(await invoke('project:restore', 'p1')).toEqual({ success: true });
    expect(mocks.restoreProject).toHaveBeenCalledWith('p1');
  });

  it.each([
    ['project:save', [{ name: 'n' }]],
    ['project:delete', [1, {}]],
    ['project:archive', [1]],
    ['project:restore', [1]],
  ])('%s answers a malformed argument with VALIDATION', async (channel, args) => {
    expect(await invoke(channel, ...args)).toEqual(validation);
  });
});
