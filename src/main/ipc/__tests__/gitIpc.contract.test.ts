import { EventEmitter } from 'node:events';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  git: {
    getGitStatus: vi.fn(),
    getUpstreamCommits: vi.fn(),
    stageFiles: vi.fn(),
    stageAllChanges: vi.fn(),
    unstageFiles: vi.fn(),
    unstageAllChanges: vi.fn(),
    discardFiles: vi.fn(),
    streamGitCommit: vi.fn(),
    addToGitignore: vi.fn(),
    pushBranch: vi.fn(),
    remoteBranchExists: vi.fn(),
    getCurrentBranch: vi.fn(),
    fetchAndListBranches: vi.fn(),
    listKnownBranches: vi.fn(),
    getCommitGraph: vi.fn(),
    getCommitDetail: vi.fn(),
    detectRepo: vi.fn(),
    initGitRepo: vi.fn(),
  },
  commitLinks: vi.fn(),
  redetectProjectGitAt: vi.fn(async (_folder: string) => {}),
  projectDefaultBranch: vi.fn(async () => ({ name: 'main', ref: 'origin/main' })),
  statusWatcher: {
    watch: vi.fn(),
    unwatch: vi.fn(),
    isWatched: vi.fn(() => true),
  },
}));

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));
vi.mock('@main/services/git', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...mocks.git,
}));
vi.mock('@main/services/review/commitLinks', () => ({ commitLinks: mocks.commitLinks }));
vi.mock('@main/services/projects/projectDefaultBranch', () => ({
  projectDefaultBranch: mocks.projectDefaultBranch,
}));
vi.mock('@main/services/projects/projectGit', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  redetectProjectGitAt: mocks.redetectProjectGitAt,
}));
vi.mock('@main/services/git/GitStatusWatcher', () => ({
  gitStatusWatcher: mocks.statusWatcher,
}));

import { ipcMain } from 'electron';
import { gitWatch, registerGitIpc } from '../gitIpc';
import { instrumentIpcHandlers } from '../instrumentIpc';
import { registerWatchTopics } from './helpers/watchTopics';

type GitMethod = keyof typeof mocks.git;
/** Taken before `instrumentIpcHandlers` swaps `ipcMain.handle` for its wrapper. */
const registered = vi.mocked(ipcMain.handle);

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
  const call = registered.mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({ sender: from } as unknown as Electron.IpcMainInvokeEvent, raw));
};
const invoke = (channel: string, raw: unknown) => invokeFrom(sender, channel, raw);
const hold = (from: EventEmitter, id: string, cwd = '/r') =>
  invokeFrom(from, 'watch:hold', { kind: 'git', id, cwd });
const letGo = (from: EventEmitter, id: string) =>
  invokeFrom(from, 'watch:release', { kind: 'git', id, cwd: '/r' });

const validation = { success: false, code: 'VALIDATION', error: expect.any(String) };
const sink = { failure: vi.fn(), exception: vi.fn() };

beforeAll(() => {
  // As main does (ipc/index.ts): the handlers report their failures by their report key.
  instrumentIpcHandlers(ipcMain, sink);
  registerGitIpc();
  registerWatchTopics({ git: gitWatch });
});

beforeEach(() => {
  for (const fn of Object.values(mocks.git)) fn.mockReset();
  mocks.commitLinks.mockReset();
  mocks.redetectProjectGitAt.mockClear();
  mocks.statusWatcher.watch.mockReset();
  mocks.statusWatcher.unwatch.mockReset();
  mocks.statusWatcher.isWatched.mockReset().mockReturnValue(true);
  sender.send.mockReset();
  for (const fn of Object.values(sink)) fn.mockReset();
});

describe('git IPC registration', () => {
  it('registers only invoke channels', () => {
    expect(vi.mocked(ipcMain.on)).not.toHaveBeenCalled();
    expect(registered.mock.calls.map(([ch]) => ch).sort()).toEqual([
      'git:commitCancel',
      'git:commitLinks',
      'git:commitStart',
      'git:currentBranch',
      'git:detect',
      'git:discardFiles',
      'git:getCommitDetail',
      'git:getCommitGraph',
      'git:getStatus',
      'git:getUpstreamCommits',
      'git:gitignoreAdd',
      'git:index',
      'git:init',
      'git:listBranches',
      'git:listKnownBranches',
      'git:push',
      'git:remoteBranchExists',
      'watch:hold',
      'watch:release',
    ]);
  });
});

describe('malformed arguments', () => {
  const cases: Array<[channel: string, raw: unknown]> = [
    ['git:detect', 42],
    ['git:init', 42],
    ['git:getStatus', 42],
    ['git:getUpstreamCommits', null],
    ['git:index', { cwd: '/r', op: 'stage', paths: 'a.ts' }],
    ['git:index', undefined],
    ['git:index', { cwd: '/r', op: 'unstage', paths: [1] }],
    ['git:index', { op: 'unstage', paths: 'all' }],
    ['git:discardFiles', { filePaths: ['a.ts'] }],
    ['git:commitStart', { cwd: '/r', message: 'm', allowEmpty: 'no' }],
    ['git:gitignoreAdd', { cwd: '/r', filePath: 3 }],
    ['git:push', ['/r']],
    ['git:remoteBranchExists', { cwd: '/r' }],
    ['git:currentBranch', 7],
    ['git:getCommitGraph', { cwd: '/r', limit: '10' }],
    ['git:getCommitDetail', { cwd: '/r' }],
    ['git:commitLinks', { hash: 'abc' }],
    ['git:getCommitDetail', { cwd: '/r', hash: '--output=/tmp/x' }],
    ['git:commitLinks', { cwd: '/r', hash: '--output=/tmp/x' }],
    ['watch:hold', { kind: 'git', id: 't1' }],
    ['watch:release', { kind: 'git', id: 5, cwd: '/r' }],
  ];

  for (const [channel, raw] of cases) {
    it(`${channel} rejects ${JSON.stringify(raw)}`, async () => {
      expect(await invoke(channel, raw)).toEqual(validation);
      for (const fn of Object.values(mocks.git)) expect(fn).not.toHaveBeenCalled();
      expect(mocks.commitLinks).not.toHaveBeenCalled();
      expect(mocks.statusWatcher.watch).not.toHaveBeenCalled();
      expect(mocks.statusWatcher.unwatch).not.toHaveBeenCalled();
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
    expect(await invoke('git:commitCancel', 1)).toMatchObject({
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
      method: 'getGitStatus',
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
      channel: 'git:index',
      method: 'stageFiles',
      raw: { cwd: '/r', op: 'stage', paths: ['a.ts', 'b.ts'] },
      callArgs: ['/r', ['a.ts', 'b.ts']],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:index',
      method: 'stageAllChanges',
      raw: { cwd: '/r', op: 'stage', paths: 'all' },
      callArgs: ['/r'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:index',
      method: 'unstageFiles',
      raw: { cwd: '/r', op: 'unstage', paths: ['a.ts'] },
      callArgs: ['/r', ['a.ts']],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:index',
      method: 'unstageAllChanges',
      raw: { cwd: '/r', op: 'unstage', paths: 'all' },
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
      channel: 'git:gitignoreAdd',
      method: 'addToGitignore',
      raw: { cwd: '/r', filePath: 'dist' },
      callArgs: ['/r', 'dist'],
      result: undefined,
      response: { success: true },
    },
    {
      channel: 'git:push',
      method: 'pushBranch',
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
      method: 'getCurrentBranch',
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
      channel: 'git:listKnownBranches',
      method: 'listKnownBranches',
      raw: '/r',
      // The project's default branch, measured and handed back with the list.
      callArgs: ['/r', 'origin/main'],
      result: ['main'],
      response: {
        success: true,
        data: { branches: ['main'], defaultBranch: { name: 'main', ref: 'origin/main' } },
      },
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
      channel: 'git:detect',
      method: 'detectRepo',
      raw: '/repos/a',
      callArgs: ['/repos/a'],
      result: { isGitRepo: true },
      response: { success: true, data: { isGitRepo: true } },
    },
    {
      channel: 'git:init',
      method: 'initGitRepo',
      raw: '/repos/a',
      callArgs: ['/repos/a'],
      result: undefined,
      response: { success: true },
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
    it(`${channel} delegates to ${method}`, async () => {
      mocks.git[method].mockResolvedValue(result);
      expect(await invoke(channel, raw)).toEqual(response);
      expect(mocks.git[method]).toHaveBeenCalledWith(...callArgs);
    });
  }

  it("git:init re-detects the folder's project once the repository is made, and only then", async () => {
    const order: string[] = [];
    mocks.git.initGitRepo.mockImplementation(async () => void order.push('init'));
    mocks.redetectProjectGitAt.mockImplementation(async (folder) => void order.push(folder));
    expect(await invoke('git:init', '/repos/a')).toEqual({ success: true });
    expect(order).toEqual(['init', '/repos/a']);

    mocks.redetectProjectGitAt.mockClear();
    mocks.git.initGitRepo.mockRejectedValue(new Error('not allowed'));
    expect(await invoke('git:init', '/repos/a')).toMatchObject({ success: false });
    expect(mocks.redetectProjectGitAt).not.toHaveBeenCalled();
  });

  it('git:commitStart delegates to streamGitCommit', async () => {
    mocks.git.streamGitCommit.mockReturnValue({ cancel: vi.fn() });
    const res = await invoke('git:commitStart', { cwd: '/r', message: 'msg', allowEmpty: false });
    expect(res).toEqual({
      success: true,
      data: { requestId: expect.stringMatching(/^[0-9a-f]{16}$/) },
    });
    expect(mocks.git.streamGitCommit).toHaveBeenCalledWith(
      '/r',
      'msg',
      { allowEmpty: false },
      expect.any(Function),
      expect.any(Function),
    );

    // Parser events and the close result are forwarded on git:commitEvent, keyed by requestId.
    const { requestId } = (res as { data: { requestId: string } }).data;
    const [, , , onEvent, onClose] = mocks.git.streamGitCommit.mock.calls[0] ?? [];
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

  it('git:commitCancel delegates to streamGitCommit handle.cancel', async () => {
    const cancel = vi.fn();
    mocks.git.streamGitCommit.mockReturnValue({ cancel });
    const start = await invoke('git:commitStart', { cwd: '/r', message: 'msg' });
    const { requestId } = (start as { data: { requestId: string } }).data;

    expect(await invoke('git:commitCancel', requestId)).toEqual({ success: true });
    expect(cancel).toHaveBeenCalledOnce();
    expect(await invoke('git:commitCancel', 'missing')).toEqual({
      success: false,
      error: 'No active commit with that id',
      code: 'NOT_FOUND',
    });
  });

  it('git:commitLinks delegates to commitLinks', async () => {
    mocks.commitLinks.mockResolvedValue({ commit: 'https://x/c/abc' });
    expect(await invoke('git:commitLinks', { cwd: '/r', hash: 'abc1' })).toEqual({
      success: true,
      data: { commit: 'https://x/c/abc' },
    });
    expect(mocks.commitLinks).toHaveBeenCalledWith('/r', 'abc1');
  });

  it('a git hold starts the status watch', async () => {
    const p = page();
    expect(await hold(p, 'w1')).toEqual({ success: true });
    expect(mocks.statusWatcher.watch).toHaveBeenCalledWith('w1', '/r');
  });

  it('a git release stops the status watch', async () => {
    const p = page();
    await hold(p, 'w2');
    expect(await letGo(p, 'w2')).toEqual({ success: true });
    expect(mocks.statusWatcher.unwatch).toHaveBeenCalledWith('w2');
  });
});

describe('git:index', () => {
  const nothingCalled = () => {
    for (const fn of Object.values(mocks.git)) expect(fn).not.toHaveBeenCalled();
  };

  it('answers op discard with VALIDATION and touches nothing: discard is git:discardFiles', async () => {
    expect(await invoke('git:index', { cwd: '/r', op: 'discard', paths: ['a.ts'] })).toEqual(
      validation,
    );
    expect(await invoke('git:index', { cwd: '/r', op: 'discard', paths: 'all' })).toEqual(
      validation,
    );
    nothingCalled();
  });

  it("rejects any paths word but 'all'", async () => {
    expect(await invoke('git:index', { cwd: '/r', op: 'stage', paths: 'everything' })).toEqual(
      validation,
    );
    nothingCalled();
  });

  it('passes an empty list on as files, never as all', async () => {
    expect(await invoke('git:index', { cwd: '/r', op: 'stage', paths: [] })).toEqual({
      success: true,
    });
    expect(mocks.git.stageFiles).toHaveBeenCalledWith('/r', []);
    expect(mocks.git.stageAllChanges).not.toHaveBeenCalled();
  });

  const failing: Array<[op: 'stage' | 'unstage', method: GitMethod, paths: string[] | 'all']> = [
    ['stage', 'stageFiles', ['a.ts']],
    ['unstage', 'unstageAllChanges', 'all'],
  ];
  for (const [op, method, paths] of failing) {
    it(`reports a failed ${op} as git:index#${op}`, async () => {
      mocks.git[method].mockRejectedValue(new Error('index.lock exists'));
      expect(await invoke('git:index', { cwd: '/r', op, paths })).toMatchObject({
        success: false,
      });
      expect(sink.failure).toHaveBeenCalledWith(`git:index#${op}`, expect.any(String));
    });
  }
});

describe('a git hold is held per page', () => {
  it('a second watch from the same page starts nothing', async () => {
    const p = page();
    await hold(p, 'w3');
    await hold(p, 'w3');
    expect(mocks.statusWatcher.watch).toHaveBeenCalledTimes(1);
  });

  it("a reload stops the old page's watch", async () => {
    const p = page();
    await hold(p, 'w4');
    p.emit('did-navigate');
    expect(mocks.statusWatcher.unwatch).toHaveBeenCalledWith('w4');
  });

  it('two pages watching one checkout stop it only when both left', async () => {
    const a = page();
    const b = page();
    await hold(a, 'w5');
    await hold(b, 'w5');
    await letGo(a, 'w5');
    expect(mocks.statusWatcher.unwatch).not.toHaveBeenCalled();
    b.emit('destroyed');
    expect(mocks.statusWatcher.unwatch).toHaveBeenCalledWith('w5');
  });

  it('a folder without git holds nothing, so a later watch tries again', async () => {
    const p = page();
    mocks.statusWatcher.isWatched.mockReturnValue(false);
    await hold(p, 'w6', '/plain');
    mocks.statusWatcher.isWatched.mockReturnValue(true);
    await hold(p, 'w6', '/plain');
    expect(mocks.statusWatcher.watch).toHaveBeenCalledTimes(2);
  });
});
