import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task, GitStatus } from '@shared/types';

// gitStore imports projectsStore (for the active task) → renderer-only modules that don't load
// under the node env. Stub them exactly like the other store tests.
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    dispose: vi.fn(),
    disposeByPrefix: vi.fn(),
    restartAllForTask: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: id,
    branch: 'feature',
    path: `/wt/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;
const status = (over: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'feature',
  headSha: 'a1',
  hasUpstream: true,
  upstream: { remote: 'origin', branch: 'feature' },
  ahead: 0,
  behind: 0,
  files: [],
  ...over,
});

async function freshStores() {
  vi.resetModules();
  const git = await import('../gitStore');
  const projects = await import('@renderer/state/projects');
  const { bus } = await import('@renderer/platform');
  return { useGit: git.useGit, useProjects: projects.useProjects, bus };
}

function seedActiveTask(
  useProjects: { setState: (partial: Record<string, unknown>) => void },
  t: Task,
) {
  useProjects.setState({
    tasksByProject: { [t.projectId]: [t] },
    activeProjectId: t.projectId,
    activeTaskId: t.id,
  });
}

describe('gitStore.refreshGitStatus', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('loads status from gitGetStatus and toggles gitLoading', async () => {
    const st = status({ branch: 'feature', ahead: 2 });
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: st }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));

    await useGit.getState().refreshGitStatus('/wt/t1');

    expect(api.gitGetStatus).toHaveBeenCalledWith('/wt/t1');
    expect(useGit.getState().gitStatus).toEqual(st);
    expect(useGit.getState().gitLoading).toBe(false);
  });

  it('keeps the same status object when a poll returns an unchanged status', async () => {
    const file = {
      path: 'a.ts',
      status: 'modified' as const,
      staged: false,
      additions: 1,
      deletions: 0,
    };
    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ files: [{ ...file }] }) }),
    );
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));

    await useGit.getState().refreshGitStatus('/wt/t1');
    const first = useGit.getState().gitStatus;
    await useGit.getState().refreshGitStatus('/wt/t1');
    expect(useGit.getState().gitStatus).toBe(first);

    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ files: [{ ...file, additions: 2 }] }) }),
    );
    await useGit.getState().refreshGitStatus('/wt/t1');
    expect(useGit.getState().gitStatus).not.toBe(first);
    expect(useGit.getState().gitStatus?.files[0]?.additions).toBe(2);
  });

  it('only shows loading for the first status, not for later polls', async () => {
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));
    await useGit.getState().refreshGitStatus('/wt/t1');

    const seen: boolean[] = [];
    const off = useGit.subscribe((s) => seen.push(s.gitLoading));
    await useGit.getState().refreshGitStatus('/wt/t1');
    off();
    expect(seen).not.toContain(true);
  });

  it('leaves prior status intact and resets loading when the call throws', async () => {
    api.gitGetStatus = vi.fn(() => Promise.reject(new Error('boom')));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));
    await useGit.getState().refreshGitStatus('/wt/t1');
    expect(useGit.getState().gitStatus).toBeNull();
    expect(useGit.getState().gitLoading).toBe(false);
  });

  it("drops a reply that lands after its checkout stopped being the active task's", async () => {
    let reply!: (r: { success: true; data: GitStatus }) => void;
    api.gitGetStatus = vi.fn(() => new Promise((r) => (reply = r)));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));
    const late = useGit.getState().refreshGitStatus('/wt/t1');
    seedActiveTask(useProjects, task('t2', 'p1'));
    useGit.setState({ gitStatus: status({ headSha: 'b1' }), gitStatusCwd: '/wt/t2' });
    reply({ success: true, data: status() });
    await late;
    expect(useGit.getState()).toMatchObject({
      gitStatusCwd: '/wt/t2',
      gitStatus: { headSha: 'b1' },
    });
    expect(useGit.getState().branchByTask).toEqual({});
  });
});

describe('gitStore setters', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('setShowCommitGraph accepts a functional updater', async () => {
    const { useGit } = await freshStores();
    useGit.getState().setShowCommitGraph((v) => !v);
    expect(useGit.getState().showCommitGraph).toBe(true);
    useGit.getState().setShowCommitGraph(false);
    expect(useGit.getState().showCommitGraph).toBe(false);
  });
});

describe('gitStore git operations (resolve the active task, then refresh)', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('stageAll stages the active task path and refreshes', async () => {
    api.gitStageAll = vi.fn(() => Promise.resolve({ success: true }));
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));

    await useGit.getState().stageAll();

    expect(api.gitStageAll).toHaveBeenCalledWith('/wt/t1');
    expect(api.gitGetStatus).toHaveBeenCalledWith('/wt/t1');
  });

  it('stageFiles / unstageFiles / discardFiles pass cwd + filePaths', async () => {
    api.gitStageFiles = vi.fn(() => Promise.resolve({ success: true }));
    api.gitUnstageFiles = vi.fn(() => Promise.resolve({ success: true }));
    api.gitDiscardFiles = vi.fn(() => Promise.resolve({ success: true }));
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));

    await useGit.getState().stageFiles(['a.ts']);
    await useGit.getState().unstageFiles(['b.ts']);
    await useGit.getState().discardFiles(['c.ts']);

    expect(api.gitStageFiles).toHaveBeenCalledWith({ cwd: '/wt/t1', filePaths: ['a.ts'] });
    expect(api.gitUnstageFiles).toHaveBeenCalledWith({ cwd: '/wt/t1', filePaths: ['b.ts'] });
    expect(api.gitDiscardFiles).toHaveBeenCalledWith({ cwd: '/wt/t1', filePaths: ['c.ts'] });
  });

  it('no-ops when there is no active task', async () => {
    api.gitStageAll = vi.fn();
    const { useGit } = await freshStores();
    await useGit.getState().stageAll();
    expect(api.gitStageAll).not.toHaveBeenCalled();
  });

  it('commit throws on failure and refreshes on success', async () => {
    api.gitCommit = vi.fn(() => Promise.resolve({ success: false, error: 'nope' }));
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));

    await expect(useGit.getState().commit('msg')).rejects.toThrow('nope');

    api.gitCommit = vi.fn(() => Promise.resolve({ success: true }));
    await useGit.getState().commit('msg', { allowEmpty: true });
    expect(api.gitCommit).toHaveBeenCalledWith({
      cwd: '/wt/t1',
      message: 'msg',
      allowEmpty: true,
    });
    expect(api.gitGetStatus).toHaveBeenCalled();
  });

  it('push throws on failure', async () => {
    api.gitPush = vi.fn(() => Promise.resolve({ success: false, error: 'rejected' }));
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));
    await expect(useGit.getState().push()).rejects.toThrow('rejected');
  });
});

describe('gitStore.watchActiveTask', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    api = makeElectronApiMock();
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    api.gitWatch = vi.fn(() => Promise.resolve({ success: true }));
    api.gitUnwatch = vi.fn(() => Promise.resolve({ success: true }));
    installWindow(api);
    // A focused, visible window, so the poll runs (see platform/clock).
    const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    Object.assign(window, events);
    vi.stubGlobal('document', { hidden: false, hasFocus: () => true, ...events });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetWindow();
  });

  it('watches the task dir, refreshes immediately, and polls on the interval', async () => {
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));

    expect(api.gitWatch).toHaveBeenCalledWith({ id: 't1', cwd: '/wt/t1' });
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1); // immediate refresh

    vi.advanceTimersByTime(5000);
    expect(api.gitGetStatus).toHaveBeenCalledTimes(2); // one poll tick
  });

  it('refreshes when the watched task reports a file change', async () => {
    const { useGit, bus } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    api.gitGetStatus.mockClear();

    bus.emit('git:fileChanged', 'other'); // different task → ignored
    expect(api.gitGetStatus).not.toHaveBeenCalled();
    bus.emit('git:fileChanged', 't1'); // matching task → refresh
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1);
  });

  it('refreshes when the all-files tree sees a file come or go under the task', async () => {
    const { useGit, bus } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    api.gitGetStatus.mockClear();

    bus.emit('editor:treeChanged', { cwd: '/wt/other' }); // another folder → ignored
    expect(api.gitGetStatus).not.toHaveBeenCalled();
    bus.emit('editor:treeChanged', { cwd: '/wt/t1' });
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1);
  });

  it('null task clears status and stops watching the previous task', async () => {
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    useGit.getState().watchActiveTask(null);

    expect(api.gitUnwatch).toHaveBeenCalledWith('t1');
    expect(useGit.getState().gitStatus).toBeNull();
    api.gitGetStatus.mockClear();
    vi.advanceTimersByTime(5000);
    expect(api.gitGetStatus).not.toHaveBeenCalled(); // poll stopped
  });

  it('stopWatch tears the watcher down', async () => {
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    useGit.getState().stopWatch();
    expect(api.gitUnwatch).toHaveBeenCalledWith('t1');
  });
});

describe('gitStore: whether HEAD moved', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetWindow();
  });

  it('says HEAD moved on a branch, commit, pull or push, not on file edits', async () => {
    const { headMoved } = await import('../gitStore');
    expect(headMoved(status(), status())).toBe(false);
    const edit = {
      path: 'a.ts',
      status: 'modified' as const,
      staged: false,
      additions: 1,
      deletions: 0,
    };
    expect(headMoved(status(), status({ files: [edit] }))).toBe(false);
    expect(headMoved(status(), status({ branch: 'other' }))).toBe(true);
    expect(headMoved(status(), status({ headSha: 'b2' }))).toBe(true);
    expect(headMoved(status(), status({ ahead: 1 }))).toBe(true);
    expect(headMoved(status(), status({ behind: 1 }))).toBe(true);
    expect(headMoved(status({ hasUpstream: false }), status())).toBe(true);
  });

  it('tells statuses apart by HEAD, so a moved HEAD reaches subscribers', async () => {
    const { sameGitStatus } = await import('../gitStore');
    expect(sameGitStatus(status(), status())).toBe(true);
    expect(sameGitStatus(status(), status({ headSha: 'b2' }))).toBe(false);
  });
});

describe('gitStore branchByTask (the live branch, not the one recorded at creation)', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it("readBranch records a task's checked-out branch", async () => {
    api.gitCurrentBranch = vi.fn((cwd: string) =>
      Promise.resolve({ success: true, data: cwd === '/wt/t1' ? 'renamed' : null }),
    ) as unknown as typeof api.gitCurrentBranch;
    const { useGit } = await freshStores();
    await useGit.getState().readBranch('t1', '/wt/t1');
    await useGit.getState().readBranch('t2', '/wt/t2');
    expect(api.gitCurrentBranch).toHaveBeenCalledWith('/wt/t1');
    expect(useGit.getState().branchByTask).toEqual({ t1: 'renamed', t2: null });
  });

  it('keeps the last known branch when a lookup fails', async () => {
    api.gitCurrentBranch = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: 'renamed' })
      .mockResolvedValue({ success: false, error: 'gone' });
    const { useGit } = await freshStores();
    await useGit.getState().readBranch('t1', '/wt/t1');
    await useGit.getState().readBranch('t1', '/wt/t1');
    expect(useGit.getState().branchByTask.t1).toBe('renamed');
  });

  it("refreshGitStatus records the active task's branch from its status", async () => {
    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ branch: 'switched' }) }),
    );
    const { useGit, useProjects } = await freshStores();
    seedActiveTask(useProjects, task('t1', 'p1'));
    await useGit.getState().refreshGitStatus('/wt/t1');
    // A status for another checkout says nothing about the active task.
    await useGit.getState().refreshGitStatus('/elsewhere');
    expect(useGit.getState().branchByTask).toEqual({ t1: 'switched' });
  });
});
