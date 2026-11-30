import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Task, GitStatus } from '@shared/types';

// gitStore imports projectsStore (for the tasks at a folder) → renderer-only modules that don't
// load under the node env. Stub them exactly like the other store tests.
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
const files = (...list: Array<Partial<GitStatus['files'][number]>>) => list as GitStatus['files'];

async function freshStores() {
  vi.resetModules();
  const git = await import('../gitStore');
  const actions = await import('../actions');
  const projects = await import('@renderer/state/projects');
  const { bus } = await import('@renderer/platform');
  return {
    useGit: git.useGit,
    gitStatus: git.gitStatus,
    actions,
    useProjects: projects.useProjects,
    bus,
  };
}

function seedTasks(
  useProjects: { setState: (partial: Record<string, unknown>) => void },
  active: Task,
  others: Task[] = [],
) {
  useProjects.setState({
    tasksByProject: { [active.projectId]: [active, ...others] },
    activeProjectId: active.projectId,
    activeTaskId: active.id,
  });
}

type Held = { cwd: string; answer: (data: GitStatus) => void };
/** `gitGetStatus`'s replies held until the test answers them, in call order. */
function holdStatusReplies(api: ReturnType<typeof makeElectronApiMock>): Held[] {
  const held: Held[] = [];
  api.gitGetStatus = vi.fn(
    (cwd: string) =>
      new Promise((resolve) =>
        held.push({ cwd, answer: (data) => resolve({ success: true, data }) }),
      ),
  ) as unknown as typeof api.gitGetStatus;
  return held;
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('gitStatus (a resource keyed by checkout)', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it("reads a checkout's status from gitGetStatus", async () => {
    const st = status({ branch: 'feature', ahead: 2 });
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: st }));
    const { gitStatus } = await freshStores();

    await gitStatus.refresh('/wt/t1');

    expect(api.gitGetStatus).toHaveBeenCalledWith('/wt/t1');
    expect(gitStatus.get('/wt/t1')).toMatchObject({ data: st, status: 'ready' });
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
    const { gitStatus } = await freshStores();

    await gitStatus.refresh('/wt/t1');
    const first = gitStatus.get('/wt/t1').data;
    await gitStatus.refresh('/wt/t1');
    expect(gitStatus.get('/wt/t1').data).toBe(first);

    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ files: [{ ...file, additions: 2 }] }) }),
    );
    await gitStatus.refresh('/wt/t1');
    expect(gitStatus.get('/wt/t1').data).not.toBe(first);
    expect(gitStatus.get('/wt/t1').data?.files[0]?.additions).toBe(2);
  });

  it('only says loading for the first status, not for later polls', async () => {
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { gitStatus } = await freshStores();
    await gitStatus.refresh('/wt/t1');

    const seen: string[] = [];
    const off = gitStatus.watch((_cwd, s) => seen.push(s.status));
    await gitStatus.refresh('/wt/t1');
    off();
    expect(seen).not.toContain('loading');
  });

  it('keeps the last good status when a read fails', async () => {
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { gitStatus } = await freshStores();
    await gitStatus.refresh('/wt/t1');
    api.gitGetStatus = vi.fn(() => Promise.reject(new Error('boom')));
    await gitStatus.refresh('/wt/t1').catch(() => {});
    expect(gitStatus.get('/wt/t1')).toMatchObject({ data: status(), status: 'error' });
  });

  it("the previous task's status is never the new task's", async () => {
    const held = holdStatusReplies(api);
    const { useGit, gitStatus } = await freshStores();
    useGit.getState().watchActiveTask(task('a', 'p1'));
    held.shift()!.answer(status({ files: files({ path: 'a-only.ts' }) }));
    await settle();
    expect(gitStatus.get('/wt/a').data?.files[0]?.path).toBe('a-only.ts');

    useGit.getState().watchActiveTask(task('b', 'p1'));
    // B's read is out: until it lands B has no status, not A's.
    expect(gitStatus.get('/wt/b').data).toBeUndefined();
  });

  it("A's status landing after the switch to B leaves B's alone", async () => {
    const held = holdStatusReplies(api);
    const { useGit, gitStatus } = await freshStores();
    useGit.getState().watchActiveTask(task('a', 'p1'));
    useGit.getState().watchActiveTask(task('b', 'p1'));
    const [forA, forB] = [held.shift()!, held.shift()!];
    forB.answer(status({ headSha: 'b1' }));
    forA.answer(status({ headSha: 'a1' }));
    await settle();
    expect(gitStatus.get('/wt/b').data?.headSha).toBe('b1');
    expect(gitStatus.get('/wt/a').data?.headSha).toBe('a1');
  });

  it('coming back to a task shows its own last status, stale, until it is read again', async () => {
    const held = holdStatusReplies(api);
    const { useGit, gitStatus } = await freshStores();
    const { headMoved } = await import('../gitStore');
    useGit.getState().watchActiveTask(task('a', 'p1'));
    held.shift()!.answer(status({ headSha: 'a1' }));
    useGit.getState().watchActiveTask(task('b', 'p1'));
    held.shift()!.answer(status({ headSha: 'b1' }));
    await settle();
    const moves: string[] = [];
    const off = gitStatus.watch((cwd, now, was) => {
      if (now.data && was.data && headMoved(was.data, now.data)) moves.push(cwd);
    });

    // HEAD moved in A while away: what was held of it shows, marked stale
    // (its single-file discard waits, `fileActions`), as it is read again.
    useGit.getState().watchActiveTask(task('a', 'p1'));
    expect(gitStatus.get('/wt/a')).toMatchObject({ data: { headSha: 'a1' }, stale: true });
    held.shift()!.answer(status({ headSha: 'a2' }));
    await settle();
    off();

    expect(gitStatus.get('/wt/a')).toMatchObject({ data: { headSha: 'a2' }, stale: false });
    // The move from the last visit to now is seen, so what HEAD moving reads goes again.
    expect(moves).toEqual(['/wt/a']);
    expect(api.gitGetStatus).toHaveBeenCalledTimes(3);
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

describe('git actions (in the checkout they were asked from, then read it again)', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('stageAll stages the given checkout and reads its status again', async () => {
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { actions } = await freshStores();

    await actions.stageAll('/wt/t1');

    expect(api.gitIndex).toHaveBeenCalledWith({ cwd: '/wt/t1', op: 'stage', paths: 'all' });
    expect(api.gitGetStatus).toHaveBeenCalledWith('/wt/t1');
  });

  it('stageFiles / unstageFiles / discardFiles pass cwd + paths', async () => {
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
    const { actions } = await freshStores();

    await actions.stageFiles('/wt/t1', ['a.ts']);
    await actions.unstageFiles('/wt/t1', ['b.ts']);
    await actions.discardFiles('/wt/t1', ['c.ts']);

    expect(api.gitIndex).toHaveBeenCalledWith({ cwd: '/wt/t1', op: 'stage', paths: ['a.ts'] });
    expect(api.gitIndex).toHaveBeenCalledWith({ cwd: '/wt/t1', op: 'unstage', paths: ['b.ts'] });
    expect(api.gitDiscardFiles).toHaveBeenCalledWith({ cwd: '/wt/t1', filePaths: ['c.ts'] });
  });

  it("a row action after a switch to B, before B's status, acts in A, never in B", async () => {
    const held = holdStatusReplies(api);
    const { useGit, actions, useProjects } = await freshStores();
    const [a, b] = [task('a', 'p1'), task('b', 'p1')];
    seedTasks(useProjects, a, [b]);
    useGit.getState().watchActiveTask(a);
    held.shift()!.answer(status({ files: files({ path: 'same.ts' }) }));
    await settle();
    // A's rows are on screen, and the action is the row's: in A's checkout.
    const rowCwd = '/wt/a';
    seedTasks(useProjects, b, [a]);
    useGit.getState().watchActiveTask(b);

    const staged = actions.stageFiles(rowCwd, ['same.ts']);
    const discarded = actions.discardFiles(rowCwd, ['same.ts']);
    await settle();
    for (const reply of held.splice(0)) reply.answer(status());
    await Promise.all([staged, discarded]);

    expect(api.gitIndex).toHaveBeenCalledWith({ cwd: '/wt/a', op: 'stage', paths: ['same.ts'] });
    expect(api.gitDiscardFiles).toHaveBeenCalledWith({ cwd: '/wt/a', filePaths: ['same.ts'] });
    const cwds = [...api.gitIndex.mock.calls, ...api.gitDiscardFiles.mock.calls].map(
      (call) => (call as unknown as [{ cwd: string }])[0].cwd,
    );
    expect(cwds).not.toContain('/wt/b');
  });

  it("a poll that began before an action's read never lands over it", async () => {
    const held = holdStatusReplies(api);
    const { useGit, gitStatus, actions, bus } = await freshStores();
    const unstaged = status({ files: files({ path: 'x.ts', staged: false }) });
    const staged = status({ files: files({ path: 'x.ts', staged: true }) });
    useGit.getState().watchActiveTask(task('a', 'p1'));
    held.shift()!.answer(unstaged);
    await settle();

    // The watch hears an edit and reads; the user stages meanwhile.
    bus.emit('git:fileChanged', 'a');
    const action = actions.stageFiles('/wt/a', ['x.ts']);
    await settle();
    const [forPoll, forAction] = [held.shift()!, held.shift()!];
    forAction.answer(staged);
    await action;
    // The watch's read began before the stage, and answers last.
    forPoll.answer(unstaged);
    await settle();

    expect(gitStatus.get('/wt/a').data?.files[0]?.staged).toBe(true);
  });

  it('push throws on failure', async () => {
    api.gitPush = vi.fn(() => Promise.resolve({ success: false, error: 'rejected' }));
    const { actions } = await freshStores();
    await expect(actions.push('/wt/t1')).rejects.toThrow('rejected');
  });
});

describe('gitStore.watchActiveTask', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    vi.useFakeTimers();
    api = makeElectronApiMock();
    api.gitGetStatus = vi.fn(() => Promise.resolve({ success: true, data: status() }));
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

    expect(api.watchHold).toHaveBeenCalledWith({ kind: 'git', id: 't1', cwd: '/wt/t1' });
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1); // immediate refresh

    await vi.advanceTimersByTimeAsync(5000);
    expect(api.gitGetStatus).toHaveBeenCalledTimes(2); // one poll tick
  });

  it('refreshes when the watched task reports a file change', async () => {
    const { useGit, bus } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    await vi.advanceTimersByTimeAsync(0);
    api.gitGetStatus.mockClear();

    bus.emit('git:fileChanged', 'other'); // different task → ignored
    expect(api.gitGetStatus).not.toHaveBeenCalled();
    bus.emit('git:fileChanged', 't1'); // matching task → refresh
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1);
  });

  it('refreshes when the all-files tree sees a file come or go under the task', async () => {
    const { useGit, bus } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    await vi.advanceTimersByTimeAsync(0);
    api.gitGetStatus.mockClear();

    bus.emit('editor:treeChanged', { cwd: '/wt/other' }); // another folder → ignored
    expect(api.gitGetStatus).not.toHaveBeenCalled();
    bus.emit('editor:treeChanged', { cwd: '/wt/t1' });
    expect(api.gitGetStatus).toHaveBeenCalledTimes(1);
  });

  it('events heard during a read read once more after it, not once each', async () => {
    const held = holdStatusReplies(api);
    const { useGit, bus } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    expect(held).toHaveLength(1);

    bus.emit('git:fileChanged', 't1');
    bus.emit('git:fileChanged', 't1');
    expect(held).toHaveLength(1); // the read in flight stands
    held.shift()!.answer(status());
    await vi.advanceTimersByTimeAsync(0);
    expect(held).toHaveLength(1); // one read after it
  });

  it('poll ticks during a slow read queue one read after it, and skip the rest', async () => {
    const held = holdStatusReplies(api);
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    await vi.advanceTimersByTimeAsync(5000 * 4);
    expect(held).toHaveLength(1); // four ticks; the first read still out
    held.shift()!.answer(status());
    await vi.advanceTimersByTimeAsync(0);
    expect(held).toHaveLength(1); // one read after it, not four
    useGit.getState().stopWatch();
  });

  it('null task stops watching the previous task', async () => {
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    useGit.getState().watchActiveTask(null);

    expect(api.watchRelease).toHaveBeenCalledWith({ kind: 'git', id: 't1', cwd: '/wt/t1' });
    api.gitGetStatus.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.gitGetStatus).not.toHaveBeenCalled(); // poll stopped
  });

  it('stopWatch tears the watcher down', async () => {
    const { useGit } = await freshStores();
    useGit.getState().watchActiveTask(task('t1', 'p1'));
    useGit.getState().stopWatch();
    expect(api.watchRelease).toHaveBeenCalledWith({ kind: 'git', id: 't1', cwd: '/wt/t1' });
  });
});

describe('gitStore: whether HEAD moved', () => {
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

  it('tells statuses apart by the upstream tracked, so a re-pointed upstream reaches the sync text', async () => {
    const { sameGitStatus } = await import('../gitStore');
    const tracking = (remote: string, branch: string) => status({ upstream: { remote, branch } });
    expect(sameGitStatus(tracking('origin', 'feature'), tracking('origin', 'feature'))).toBe(true);
    expect(sameGitStatus(tracking('origin', 'feature'), tracking('fork', 'feature'))).toBe(false);
    expect(sameGitStatus(tracking('origin', 'feature'), tracking('origin', 'other'))).toBe(false);
    expect(sameGitStatus(tracking('origin', 'feature'), status({ upstream: null }))).toBe(false);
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

  it('a status records the branch of the tasks at its checkout, and only theirs', async () => {
    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ branch: 'switched' }) }),
    );
    const { useGit, gitStatus, useProjects } = await freshStores();
    seedTasks(useProjects, task('t1', 'p1'));
    await gitStatus.refresh('/wt/t1');
    await gitStatus.refresh('/elsewhere');
    expect(useGit.getState().branchByTask).toEqual({ t1: 'switched' });
  });

  it('an older branch read never lands over a newer one', async () => {
    let oldBranch!: (r: { success: true; data: string }) => void;
    api.gitCurrentBranch = vi.fn(
      () => new Promise((r) => (oldBranch = r)),
    ) as unknown as typeof api.gitCurrentBranch;
    api.gitGetStatus = vi.fn(() =>
      Promise.resolve({ success: true, data: status({ branch: 'new' }) }),
    );
    const { useGit, gitStatus, useProjects } = await freshStores();
    seedTasks(useProjects, task('t1', 'p1'));

    const older = useGit.getState().readBranch('t1', '/wt/t1');
    await gitStatus.refresh('/wt/t1');
    expect(useGit.getState().branchByTask.t1).toBe('new');
    oldBranch({ success: true, data: 'old' });
    await older;

    expect(useGit.getState().branchByTask.t1).toBe('new');
  });

  it('keeps the order of the 64 checkouts read most lately, not of every one ever read', async () => {
    const replies = new Map<string, (r: { success: true; data: string }) => void>();
    api.gitCurrentBranch = vi.fn(
      (cwd: string) => new Promise((r) => replies.set(cwd, r)),
    ) as unknown as typeof api.gitCurrentBranch;
    const { useGit } = await freshStores();

    const first = useGit.getState().readBranch('t0', '/wt/0');
    const others = Array.from({ length: 64 }, (_, i) =>
      useGit.getState().readBranch(`t${i + 1}`, `/wt/${i + 1}`),
    );
    for (const [cwd, reply] of replies) reply({ success: true, data: `on ${cwd}` });
    await Promise.all([first, ...others]);

    // The least lately read checkout's order went: its read in flight with it.
    expect(useGit.getState().branchByTask.t0).toBeUndefined();
    expect(useGit.getState().branchByTask.t64).toBe('on /wt/64');
  });
});
