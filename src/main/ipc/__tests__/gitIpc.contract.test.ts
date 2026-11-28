import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  git: {
    getStatus: vi.fn(),
    getUpstreamCommits: vi.fn(),
    getDiff: vi.fn(),
    getDiffUntracked: vi.fn(),
    stageFiles: vi.fn(),
    stageAll: vi.fn(),
    unstageFiles: vi.fn(),
    unstageAll: vi.fn(),
    discardFiles: vi.fn(),
    commit: vi.fn(),
    commitStreamed: vi.fn(),
    addToGitignore: vi.fn(),
    push: vi.fn(),
    remoteBranchExists: vi.fn(),
    getBranch: vi.fn(),
    checkoutBranch: vi.fn(),
    updateBranchToRemote: vi.fn(),
    fetchAndListBranches: vi.fn(),
    getCommitGraph: vi.fn(),
    getCommitDetail: vi.fn(),
  },
  commitLinks: vi.fn(),
  startWatching: vi.fn(),
  stopWatching: vi.fn(),
  execFile: vi.fn(),
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git/GitService', () => ({ GitService: mocks.git }));
vi.mock('@main/services/review/commitLinks', () => ({ commitLinks: mocks.commitLinks }));
vi.mock('@main/services/git/FileWatcherService', () => ({
  startWatching: mocks.startWatching,
  stopWatching: mocks.stopWatching,
}));
vi.mock('child_process', () => ({ execFile: mocks.execFile }));
vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  existsSync: mocks.existsSync,
  mkdirSync: mocks.mkdirSync,
}));
vi.mock('os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('os')>()),
  homedir: () => '/home/test',
}));

import { ipcMain } from 'electron';
import { registerGitIpc } from '../gitIpc';

type GitMethod = keyof typeof mocks.git;

const sender = { isDestroyed: vi.fn(() => false), send: vi.fn() };
const event = { sender } as unknown as Electron.IpcMainInvokeEvent;

const invoke = (channel: string, raw: unknown): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1](event, raw));
};

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };

beforeAll(() => registerGitIpc());

beforeEach(() => {
  for (const fn of Object.values(mocks.git)) fn.mockReset();
  mocks.commitLinks.mockReset();
  mocks.startWatching.mockReset();
  mocks.stopWatching.mockReset();
  mocks.execFile.mockReset();
  mocks.existsSync.mockReset().mockReturnValue(false);
  mocks.mkdirSync.mockReset();
  sender.send.mockReset();
});

describe('git IPC registration', () => {
  it('registers only invoke channels', () => {
    expect(vi.mocked(ipcMain.on)).not.toHaveBeenCalled();
    expect(
      vi
        .mocked(ipcMain.handle)
        .mock.calls.map(([ch]) => ch)
        .sort(),
    ).toEqual([
      'git:checkoutBranch',
      'git:clone',
      'git:commit',
      'git:commitCancel',
      'git:commitLinks',
      'git:commitStart',
      'git:currentBranch',
      'git:discardFiles',
      'git:getCommitDetail',
      'git:getCommitGraph',
      'git:getDiff',
      'git:getDiffUntracked',
      'git:getStatus',
      'git:getUpstreamCommits',
      'git:gitignoreAdd',
      'git:listBranches',
      'git:push',
      'git:remoteBranchExists',
      'git:stageAll',
      'git:stageFiles',
      'git:unstageAll',
      'git:unstageFiles',
      'git:unwatch',
      'git:updateBranchToRemote',
      'git:watch',
    ]);
  });
});

describe('malformed arguments', () => {
  const cases: Array<[channel: string, raw: unknown]> = [
    ['git:clone', { url: 1 }],
    ['git:getStatus', 42],
    ['git:getUpstreamCommits', null],
    ['git:getDiff', { cwd: '/r', staged: 'yes' }],
    ['git:getDiffUntracked', { cwd: '/r' }],
    ['git:stageFiles', { cwd: '/r', filePaths: 'a.ts' }],
    ['git:stageAll', undefined],
    ['git:unstageFiles', { cwd: '/r', filePaths: [1] }],
    ['git:unstageAll', {}],
    ['git:discardFiles', { filePaths: ['a.ts'] }],
    ['git:commit', { cwd: '/r' }],
    ['git:commitStart', { cwd: '/r', message: 'm', allowEmpty: 'no' }],
    ['git:gitignoreAdd', { cwd: '/r', filePath: 3 }],
    ['git:push', ['/r']],
    ['git:remoteBranchExists', { cwd: '/r' }],
    ['git:currentBranch', 7],
    ['git:getCommitGraph', { cwd: '/r', limit: '10' }],
    ['git:getCommitDetail', { cwd: '/r' }],
    ['git:commitLinks', { hash: 'abc' }],
    ['git:watch', { id: 't1' }],
    ['git:unwatch', 5],
  ];

  for (const [channel, raw] of cases) {
    it(`${channel} rejects a malformed argument`, async () => {
      expect(await invoke(channel, raw)).toEqual(validation);
      for (const fn of Object.values(mocks.git)) expect(fn).not.toHaveBeenCalled();
      expect(mocks.execFile).not.toHaveBeenCalled();
      expect(mocks.commitLinks).not.toHaveBeenCalled();
      expect(mocks.startWatching).not.toHaveBeenCalled();
      expect(mocks.stopWatching).not.toHaveBeenCalled();
    });
  }

  it('git:checkoutBranch rejects a malformed argument', async () => {
    const res = await invoke('git:checkoutBranch', { cwd: '/r' });
    expect(res).toEqual({
      success: false,
      error: expect.stringContaining('git:checkoutBranch'),
      code: 'VALIDATION',
    });
    expect(mocks.git.checkoutBranch).not.toHaveBeenCalled();
  });

  it('git:updateBranchToRemote rejects a malformed argument', async () => {
    const res = await invoke('git:updateBranchToRemote', { cwd: '/r' });
    expect(res).toEqual({
      success: false,
      error: expect.stringContaining('git:updateBranchToRemote'),
      code: 'VALIDATION',
    });
    expect(mocks.git.updateBranchToRemote).not.toHaveBeenCalled();
  });

  it('git:listBranches rejects a malformed argument', async () => {
    const res = await invoke('git:listBranches', 1);
    expect(res).toEqual({
      success: false,
      error: expect.stringContaining('git:listBranches'),
      code: 'VALIDATION',
    });
    expect(mocks.git.fetchAndListBranches).not.toHaveBeenCalled();
  });

  it("git:listBranches answers a failed fetch with git's first line and a code", async () => {
    mocks.git.fetchAndListBranches.mockRejectedValue(
      Object.assign(new Error('Command failed: git fetch'), {
        stderr: 'fatal: not a git repository\nmore\n',
      }),
    );
    expect(await invoke('git:listBranches', '/r')).toEqual({
      success: false,
      error: 'fatal: not a git repository',
      code: 'UNKNOWN',
    });
    mocks.git.fetchAndListBranches.mockRejectedValue(new Error('offline'));
    expect(await invoke('git:listBranches', '/r')).toEqual({
      success: false,
      error: 'offline',
      code: 'UNKNOWN',
    });
  });

  it('git:commitCancel rejects a malformed argument', async () => {
    expect(await invoke('git:commitCancel', { requestId: 1 })).toMatchObject({
      success: false,
      code: 'VALIDATION',
      error: expect.stringContaining('git:commitCancel'),
    });
  });
});

describe('delegation', () => {
  const cases: Array<{
    channel: string;
    method: GitMethod;
    raw: unknown;
    callArgs: unknown[];
    result: unknown;
    response: unknown;
  }> = [
    {
      channel: 'git:getStatus',
      method: 'getStatus',
      raw: '/r',
      callArgs: ['/r'],
      result: { files: [] },
      response: { success: true, data: { files: [] } },
    },
    {
      channel: 'git:getUpstreamCommits',
      method: 'getUpstreamCommits',
      raw: '/r',
      callArgs: ['/r'],
      result: { commits: [] },
      response: { success: true, data: { commits: [] } },
    },
    {
      channel: 'git:getDiff',
      method: 'getDiff',
      raw: { cwd: '/r', filePath: 'a.ts', staged: true, contextLines: 3 },
      callArgs: ['/r', 'a.ts', true, 3],
      result: { hunks: [] },
      response: { success: true, data: { hunks: [] } },
    },
    {
      channel: 'git:getDiffUntracked',
      method: 'getDiffUntracked',
      raw: { cwd: '/r', filePath: 'b.ts', contextLines: 5 },
      callArgs: ['/r', 'b.ts', 5],
      result: { hunks: [] },
      response: { success: true, data: { hunks: [] } },
    },
    {
      channel: 'git:stageFiles',
      method: 'stageFiles',
      raw: { cwd: '/r', filePaths: ['a.ts', 'b.ts'] },
      callArgs: ['/r', ['a.ts', 'b.ts']],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:stageAll',
      method: 'stageAll',
      raw: '/r',
      callArgs: ['/r'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:unstageFiles',
      method: 'unstageFiles',
      raw: { cwd: '/r', filePaths: ['a.ts'] },
      callArgs: ['/r', ['a.ts']],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:unstageAll',
      method: 'unstageAll',
      raw: '/r',
      callArgs: ['/r'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:discardFiles',
      method: 'discardFiles',
      raw: { cwd: '/r', filePaths: ['a.ts'] },
      callArgs: ['/r', ['a.ts']],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:commit',
      method: 'commit',
      raw: { cwd: '/r', message: 'msg', allowEmpty: true },
      callArgs: ['/r', 'msg', { allowEmpty: true }],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:gitignoreAdd',
      method: 'addToGitignore',
      raw: { cwd: '/r', filePath: 'dist' },
      callArgs: ['/r', 'dist'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:push',
      method: 'push',
      raw: '/r',
      callArgs: ['/r'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:remoteBranchExists',
      method: 'remoteBranchExists',
      raw: { cwd: '/r', branch: 'main' },
      callArgs: ['/r', 'main'],
      result: true,
      response: { success: true, data: true },
    },
    {
      channel: 'git:currentBranch',
      method: 'getBranch',
      raw: '/r',
      callArgs: ['/r'],
      result: 'main',
      response: { success: true, data: 'main' },
    },
    {
      channel: 'git:checkoutBranch',
      method: 'checkoutBranch',
      raw: { cwd: '/r', branch: 'feat' },
      callArgs: ['/r', 'feat'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:updateBranchToRemote',
      method: 'updateBranchToRemote',
      raw: { cwd: '/r', branch: 'feat' },
      callArgs: ['/r', 'feat'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:listBranches',
      method: 'fetchAndListBranches',
      raw: '/r',
      callArgs: ['/r'],
      result: ['main', 'feat'],
      response: { success: true, data: ['main', 'feat'] },
    },
    {
      channel: 'git:getCommitGraph',
      method: 'getCommitGraph',
      raw: { cwd: '/r', limit: 50, skip: 10 },
      callArgs: ['/r', 50, 10],
      result: { commits: [] },
      response: { success: true, data: { commits: [] } },
    },
    {
      channel: 'git:getCommitDetail',
      method: 'getCommitDetail',
      raw: { cwd: '/r', hash: 'abc123' },
      callArgs: ['/r', 'abc123'],
      result: { hash: 'abc123' },
      response: { success: true, data: { hash: 'abc123' } },
    },
  ];

  for (const { channel, method, raw, callArgs, result, response } of cases) {
    it(`${channel} delegates to GitService.${method}`, async () => {
      mocks.git[method].mockResolvedValue(result);
      expect(await invoke(channel, raw)).toEqual(response);
      expect(mocks.git[method]).toHaveBeenCalledWith(...callArgs);
    });
  }

  it('git:clone delegates to execFile git clone', async () => {
    mocks.execFile.mockImplementation(
      (_cmd: string, _args: string[], _opts: object, cb: (e: null, r: object) => void) =>
        cb(null, { stdout: '', stderr: '' }),
    );
    const res = await invoke('git:clone', { url: 'https://github.com/o/repo.git' });
    expect(res).toEqual({
      success: true,
      data: { path: '/home/test/Dash/repo', name: 'repo' },
    });
    expect(mocks.mkdirSync).toHaveBeenCalledWith('/home/test/Dash', { recursive: true });
    expect(mocks.execFile).toHaveBeenCalledWith(
      'git',
      ['clone', 'https://github.com/o/repo.git', '/home/test/Dash/repo'],
      { timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
      expect.any(Function),
    );
  });

  it('git:commitStart delegates to GitService.commitStreamed', async () => {
    mocks.git.commitStreamed.mockReturnValue({ cancel: vi.fn() });
    const res = await invoke('git:commitStart', { cwd: '/r', message: 'msg', allowEmpty: false });
    expect(res).toEqual({
      success: true,
      data: { requestId: expect.stringMatching(/^[0-9a-f]{16}$/) },
    });
    expect(mocks.git.commitStreamed).toHaveBeenCalledWith(
      '/r',
      'msg',
      { allowEmpty: false },
      expect.any(Function),
      expect.any(Function),
    );

    // Parser events and the close result are forwarded on git:commitEvent, keyed by requestId.
    const { requestId } = (res as { data: { requestId: string } }).data;
    const [, , , onEvent, onClose] = mocks.git.commitStreamed.mock.calls[0] ?? [];
    onEvent({ type: 'hook' });
    onClose({ success: true });
    expect(sender.send).toHaveBeenNthCalledWith(1, 'git:commitEvent', {
      requestId,
      event: { type: 'hook' },
    });
    expect(sender.send).toHaveBeenNthCalledWith(2, 'git:commitEvent', {
      requestId,
      event: { type: 'close', success: true },
    });
  });

  it('git:commitCancel delegates to GitService.commitStreamed handle.cancel', async () => {
    const cancel = vi.fn();
    mocks.git.commitStreamed.mockReturnValue({ cancel });
    const start = await invoke('git:commitStart', { cwd: '/r', message: 'msg' });
    const { requestId } = (start as { data: { requestId: string } }).data;

    expect(await invoke('git:commitCancel', { requestId })).toEqual({ success: true });
    expect(cancel).toHaveBeenCalledOnce();
    expect(await invoke('git:commitCancel', { requestId: 'missing' })).toEqual({
      success: false,
      error: 'No active commit with that id',
      code: 'NOT_FOUND',
    });
  });

  it('git:commitLinks delegates to commitLinks', async () => {
    mocks.commitLinks.mockResolvedValue({ commit: 'https://x/c/abc' });
    expect(await invoke('git:commitLinks', { cwd: '/r', hash: 'abc' })).toEqual({
      success: true,
      data: { commit: 'https://x/c/abc' },
    });
    expect(mocks.commitLinks).toHaveBeenCalledWith('/r', 'abc');
  });

  it('git:watch delegates to FileWatcherService.startWatching', async () => {
    expect(await invoke('git:watch', { id: 't1', cwd: '/r' })).toEqual({ success: true });
    expect(mocks.startWatching).toHaveBeenCalledWith('t1', '/r');
  });

  it('git:unwatch delegates to FileWatcherService.stopWatching', async () => {
    expect(await invoke('git:unwatch', 't1')).toEqual({ success: true });
    expect(mocks.stopWatching).toHaveBeenCalledWith('t1');
  });
});
