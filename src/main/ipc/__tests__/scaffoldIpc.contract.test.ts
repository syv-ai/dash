import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const mocks = vi.hoisted(() => ({
  buildSourceCommand: vi.fn(),
  getCloneMethod: vi.fn(),
  sendTo: vi.fn(),
  expandUserPath: vi.fn(),
  startScaffold: vi.fn(),
  startCommandPty: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git/cloneMethods', () => ({
  buildSourceCommand: mocks.buildSourceCommand,
}));
vi.mock('@shared/cloneMethods', () => ({
  getCloneMethod: mocks.getCloneMethod,
}));
vi.mock('@main/utils/broadcast', () => ({ sendTo: mocks.sendTo }));
vi.mock('@main/services/projects/projectSourcePaths', async (actual) => ({
  ...(await actual<object>()),
  expandUserPath: mocks.expandUserPath,
}));
vi.mock('@main/services/projects/scaffoldRun', () => ({ startScaffold: mocks.startScaffold }));
vi.mock('@main/services/session', () => ({ startCommandPty: mocks.startCommandPty }));

import { ipcMain } from 'electron';
import { registerScaffoldIpc } from '../scaffoldIpc';

const sender = { id: 1 };
const send = (channel: string, raw: unknown): void => {
  const call = vi.mocked(ipcMain.on).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  call[1]({ sender } as unknown as Electron.IpcMainEvent, raw);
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
    expect(mocks.sendTo).not.toHaveBeenCalled();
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
    expect(mocks.sendTo).not.toHaveBeenCalled();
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
    expect(mocks.startScaffold).toHaveBeenCalledWith(
      {
        sessionId: 's1',
        command: built.command,
        cwd: built.cwd,
        detect: built.detect,
        dest: built.dest,
        cols: 80,
        rows: 24,
      },
      sender,
      { startPty: expect.any(Function) },
    );
    // The generator runs as a PTY of its own kind, owned by the window.
    const [, , deps] = mocks.startScaffold.mock.calls[0]!;
    void deps.startPty({ id: 'scaffold:s1', owner: sender });
    expect(mocks.startCommandPty).toHaveBeenCalledWith({
      id: 'scaffold:s1',
      owner: sender,
      kind: 'scaffold',
    });
  });
});
