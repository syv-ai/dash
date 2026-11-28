import { EventEmitter } from 'node:events';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  git: {
    getStatus: vi.fn(),
    getUpstreamCommits: vi.fn(),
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
    fetchAndListBranches: vi.fn(),
    getCommitGraph: vi.fn(),
    getCommitDetail: vi.fn(),
  },
  commitLinks: vi.fn(),
  startWatching: vi.fn(),
  stopWatching: vi.fn(),
  isWatching: vi.fn(() => true),
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git/GitService', () => ({ GitService: mocks.git }));
vi.mock('@main/services/review/commitLinks', () => ({ commitLinks: mocks.commitLinks }));
vi.mock('@main/services/git/FileWatcherService', () => ({
  startWatching: mocks.startWatching,
  stopWatching: mocks.stopWatching,
  isWatching: mocks.isWatching,
}));

import { ipcMain } from 'electron';
import { registerGitIpc } from '../gitIpc';

type GitMethod = keyof typeof mocks.git;

let nextPage = 1;
/** A page's web contents: what `sendTo` and the per-page watches use. */
const page = () =>
  Object.assign(new EventEmitter(), {
    id: nextPage++,
    isDestroyed: vi.fn(() => false),
    send: vi.fn(),
  });
const sender = page();

const invokeFrom = (from: EventEmitter, channel: string, raw: unknown): Promise<unknown> => {
  const call = vi.mocked(ipcMain.handle).mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({ sender: from } as unknown as Electron.IpcMainInvokeEvent, raw));
};
const invoke = (channel: string, raw: unknown) => invokeFrom(sender, channel, raw);

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };

beforeAll(() => registerGitIpc());

beforeEach(() => {
  for (const fn of Object.values(mocks.git)) fn.mockReset();
  mocks.commitLinks.mockReset();
  mocks.startWatching.mockReset();
  mocks.stopWatching.mockReset();
  mocks.isWatching.mockReset().mockReturnValue(true);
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
      'git:commit',
      'git:commitCancel',
      'git:commitLinks',
      'git:commitStart',
      'git:currentBranch',
      'git:discardFiles',
      'git:getCommitDetail',
      'git:getCommitGraph',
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
      'git:watch',
    ]);
  });
});

describe('malformed arguments', () => {
  const cases: Array<[channel: string, raw: unknown]> = [
    ['git:getStatus', 42],
    ['git:getUpstreamCommits', null],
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
      expect(mocks.commitLinks).not.toHaveBeenCalled();
      expect(mocks.startWatching).not.toHaveBeenCalled();
      expect(mocks.stopWatching).not.toHaveBeenCalled();
    });
  }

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
    const p = page();
    expect(await invokeFrom(p, 'git:watch', { id: 'w1', cwd: '/r' })).toEqual({ success: true });
    expect(mocks.startWatching).toHaveBeenCalledWith('w1', '/r');
  });

  it('git:unwatch delegates to FileWatcherService.stopWatching', async () => {
    const p = page();
    await invokeFrom(p, 'git:watch', { id: 'w2', cwd: '/r' });
    expect(await invokeFrom(p, 'git:unwatch', 'w2')).toEqual({ success: true });
    expect(mocks.stopWatching).toHaveBeenCalledWith('w2');
  });
});

describe('git:watch is held per page', () => {
  it('a second watch from the same page starts nothing', async () => {
    const p = page();
    await invokeFrom(p, 'git:watch', { id: 'w3', cwd: '/r' });
    await invokeFrom(p, 'git:watch', { id: 'w3', cwd: '/r' });
    expect(mocks.startWatching).toHaveBeenCalledTimes(1);
  });

  it("a reload stops the old page's watch", async () => {
    const p = page();
    await invokeFrom(p, 'git:watch', { id: 'w4', cwd: '/r' });
    p.emit('did-navigate');
    expect(mocks.stopWatching).toHaveBeenCalledWith('w4');
  });

  it('two pages watching one checkout stop it only when both left', async () => {
    const a = page();
    const b = page();
    await invokeFrom(a, 'git:watch', { id: 'w5', cwd: '/r' });
    await invokeFrom(b, 'git:watch', { id: 'w5', cwd: '/r' });
    await invokeFrom(a, 'git:unwatch', 'w5');
    expect(mocks.stopWatching).not.toHaveBeenCalled();
    b.emit('destroyed');
    expect(mocks.stopWatching).toHaveBeenCalledWith('w5');
  });

  it('a folder without git holds nothing, so a later watch tries again', async () => {
    const p = page();
    mocks.isWatching.mockReturnValue(false);
    await invokeFrom(p, 'git:watch', { id: 'w6', cwd: '/plain' });
    mocks.isWatching.mockReturnValue(true);
    await invokeFrom(p, 'git:watch', { id: 'w6', cwd: '/plain' });
    expect(mocks.startWatching).toHaveBeenCalledTimes(2);
  });
});
