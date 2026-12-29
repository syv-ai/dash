import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task, CreateTaskOptions } from '@shared/types';
import type { DeleteProjectOptions } from '@shared/taskOptions';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import '../projectsStore';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const proj = (id: string, over: Partial<Project> = {}): Project =>
  ({
    id,
    name: id,
    path: `/p/${id}`,
    isGitRepo: true,
    gitRemote: null,
    gitBranch: 'main',
    ...over,
  }) as Project;
const task = (id: string, projectId: string, over: Partial<Task> = {}): Task =>
  ({
    id,
    projectId,
    name: id,
    branch: 'b',
    path: `/p/${projectId}/${id}`,
    useWorktree: true,
    archivedAt: null,
    ...over,
  }) as Task;

// Import AFTER mocks/window so the module reads the stubbed window at first use.
let store: typeof import('../projectsStore');
/** What the store said it let go of since the last freshStore: a task's
 *  terminals (the terminal module disposes them) and a gone task's folder
 *  (the editor closes it). */
let released: import('../projectsStore').TaskTerminalsReleased[] = [];
let freedFolders: string[] = [];

async function freshStore() {
  vi.resetModules();
  store = await import('../projectsStore');
  released = [];
  freedFolders = [];
  store.onTaskTerminalsReleased((r) => released.push(r));
  store.onTaskFolderReleased((path) => freedFolders.push(path));
  return store.useProjects;
}

describe('projectsStore state + selectors', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('setActiveProject persists to the activeProjectId localStorage key', async () => {
    const useProjects = await freshStore();
    useProjects.getState().setActiveProject('p1');
    expect(useProjects.getState().activeProjectId).toBe('p1');
    expect(window.localStorage.getItem('activeProjectId')).toBe('p1');
    useProjects.getState().setActiveProject(null);
    expect(window.localStorage.getItem('activeProjectId')).toBeNull();
  });

  it("setActiveProject deselects another project's task in the same write, and keeps its own or one not loaded yet", async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1'), proj('p2')],
      tasksByProject: { p1: [task('t1', 'p1')], p2: [] },
    });
    useProjects.getState().setActiveTask('t1');
    useProjects.getState().setActiveProject('p1');
    expect(useProjects.getState().activeTaskId).toBe('t1');
    const writes: Array<[string | null, string | null]> = [];
    const off = useProjects.subscribe((s) => writes.push([s.activeProjectId, s.activeTaskId]));
    useProjects.getState().setActiveProject('p2');
    off();
    expect(writes).toEqual([['p2', null]]);
    expect(window.localStorage.getItem('activeTaskId')).toBeNull();
    // A restored selection whose lists haven't landed yet: nothing tells its project.
    useProjects.getState().setActiveTask('unloaded');
    useProjects.getState().setActiveProject('p1');
    expect(useProjects.getState().activeTaskId).toBe('unloaded');
  });

  it('setActiveTask persists to the activeTaskId localStorage key', async () => {
    const useProjects = await freshStore();
    useProjects.getState().setActiveTask('t1');
    expect(window.localStorage.getItem('activeTaskId')).toBe('t1');
    useProjects.getState().setActiveTask(null);
    expect(window.localStorage.getItem('activeTaskId')).toBeNull();
  });

  it('selectActiveProject / selectActiveTask / selectActiveProjectTasks', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1'), proj('p2')],
      tasksByProject: {
        p1: [task('t1', 'p1'), task('t2', 'p1', { archivedAt: '123' })],
        p2: [task('t3', 'p2')],
      },
      activeProjectId: 'p1',
      activeTaskId: 't3',
    });
    const s = useProjects.getState();
    expect(store.selectActiveProject(s)?.id).toBe('p1');
    expect(store.selectActiveTask(s)?.id).toBe('t3'); // searches all projects
    expect(store.selectActiveProjectTasks(s).map((t) => t.id)).toEqual(['t1']); // non-archived for active project
  });

  it('selectTaskById / selectTaskByPath search every project and return the stored task', async () => {
    const useProjects = await freshStore();
    const archived = task('t2', 'p1', { archivedAt: '123' });
    const other = task('t3', 'p2', { path: '/elsewhere/t3' });
    useProjects.setState({
      tasksByProject: { p1: [task('t1', 'p1'), archived], p2: [other] },
    });
    const s = useProjects.getState();
    // Same object by reference, so a hook can select it without useShallow.
    expect(store.selectTaskById(s, 't3')).toBe(other);
    expect(store.selectTaskById(s, 't2')).toBe(archived); // archived included
    expect(store.selectTaskById(s, 'nope')).toBeUndefined();
    expect(store.selectTaskByPath(s, '/elsewhere/t3')).toBe(other);
    expect(store.selectTaskByPath(s, '/nowhere')).toBeUndefined();
    // Works on a component's own snapshot too.
    expect(
      store.selectTaskById({ tasksByProject: s.tasksByProject, orchestrator: null }, 't1')?.id,
    ).toBe('t1');
  });

  it('selectTaskByPath picks the preferred task of several sharing a folder', async () => {
    const useProjects = await freshStore();
    const shared = { path: '/plain', branch: '', useWorktree: false };
    useProjects.setState({
      tasksByProject: {
        p: [task('a', 'p', shared), task('b', 'p', shared), task('w', 'p')],
      },
    });
    const s = useProjects.getState();
    expect(store.selectTaskByPath(s, '/plain')?.id).toBe('a');
    expect(store.selectTaskByPath(s, '/plain', 'b')?.id).toBe('b');
    // A preferred task elsewhere doesn't stand in for the folder's.
    expect(store.selectTaskByPath(s, '/plain', 'w')?.id).toBe('a');
    expect(store.selectTaskByPath(s, '/plain', null)?.id).toBe('a');
  });

  it("selectProjectHasGit reads the project's isGitRepo, archived ones too; an unknown project is git only before the list loads", async () => {
    const useProjects = await freshStore();
    expect(store.selectProjectHasGit(useProjects.getState(), 'unknown')).toBe(true);
    expect(store.selectProjectHasGit(useProjects.getState(), undefined)).toBe(true);

    api['project:list'].mockResolvedValue({
      success: true,
      data: [
        proj('git'),
        proj('plain', { isGitRepo: false }),
        proj('archived', { archivedAt: '2026-10-12', isGitRepo: false }),
      ],
    });
    await useProjects.getState().loadProjects();
    const s = useProjects.getState();
    expect(store.selectProjectHasGit(s, 'git')).toBe(true);
    expect(store.selectProjectHasGit(s, 'plain')).toBe(false);
    expect(store.selectProjectHasGit(s, 'archived')).toBe(false);
    expect(store.selectProjectHasGit(s, 'unknown')).toBe(false);
    expect(store.selectProjectHasGit(s, undefined)).toBe(false);
  });

  // App subscribes via useProjects(useShallow(selectActiveProjectTasks)). The raw selector
  // filters → a fresh array every call (a !== b), which alone would loop useSyncExternalStore;
  // useShallow only rescues it because successive outputs are SHALLOW-equal. If a future change
  // makes the output not shallow-stable for unchanged state, useShallow stops working and the
  // app loops again — this test guards that invariant in the (renderable-free) vanilla layer.
  it('selectActiveProjectTasks is shallow-stable across calls (the useShallow precondition)', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      tasksByProject: { p1: [task('t1', 'p1'), task('t2', 'p1', { archivedAt: '123' })] },
      activeProjectId: 'p1',
    });
    const s = useProjects.getState();
    const a = store.selectActiveProjectTasks(s);
    const b = store.selectActiveProjectTasks(s);
    expect(a).not.toBe(b); // raw selector allocates a new array each call (the hazard)
    expect(shallow(a, b)).toBe(true); // ...but shallow-equal, so useShallow collapses them
  });
});

describe('projectsStore loadProjects / loadTasks', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('loadProjects applies saved projectOrder and prunes stale ids', async () => {
    const useProjects = await freshStore();
    window.localStorage.setItem('projectOrder', JSON.stringify(['p2', 'p1', 'gone']));
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1'), proj('p2')] });
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(JSON.parse(window.localStorage.getItem('projectOrder')!)).toEqual(['p2', 'p1']);
  });

  it('loadProjects defaults activeProject to first only when no valid selection', async () => {
    const useProjects = await freshStore();
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1'), proj('p2')] });
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().activeProjectId).toBe('p1');
    useProjects.getState().setActiveProject('p2');
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().activeProjectId).toBe('p2'); // kept
  });

  it('a just-created project that leaves the list stops waiting for its row', async () => {
    const useProjects = await freshStore();
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1'), proj('p2')] });
    await useProjects.getState().openCreatedProject('p2');
    expect(useProjects.getState().justCreatedProjectId).toBe('p2');
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().justCreatedProjectId).toBe('p2');
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1')] });
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().justCreatedProjectId).toBeNull();
  });

  it('a superseded loadProjects resolves after the winning list lands', async () => {
    const useProjects = await freshStore();
    let releaseWinner!: () => void;
    api['project:list']
      .mockResolvedValueOnce({ success: true, data: [proj('p1')] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseWinner = () => resolve({ success: true, data: [proj('p1'), proj('p2')] });
          }),
      );
    let superseded = false;
    const first = useProjects
      .getState()
      .loadProjects()
      .then(() => (superseded = true));
    const winner = useProjects.getState().loadProjects();
    // The first response lands, but a newer call is in flight: the first waits for it.
    await new Promise((r) => setTimeout(r, 0));
    expect(superseded).toBe(false);
    releaseWinner();
    await first;
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(['p1', 'p2']);
    await winner;
  });

  it('loadTasks stores tasks under the project id', async () => {
    const useProjects = await freshStore();
    api['task:list'].mockResolvedValue({ success: true, data: [task('t1', 'p1')] });
    await useProjects.getState().loadTasks('p1');
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['t1']);
  });

  it("says why a project's tasks failed to load, and still doesn't count them as loaded", async () => {
    const useProjects = await freshStore();
    const { toast } = await import('@renderer/platform');
    vi.mocked(toast.failure).mockClear();
    useProjects.setState({ projects: [proj('p1', { name: 'Dash' })] });
    api['task:list'].mockResolvedValue({ success: false, error: 'database is locked' });
    await useProjects.getState().loadTasks('p1');
    expect(toast.failure).toHaveBeenCalledExactlyOnceWith(
      "Failed to load Dash's tasks",
      expect.objectContaining({ message: 'database is locked' }),
    );
    expect(store.selectTasksLoaded(useProjects.getState(), 'p1')).toBe(false);
  });

  it("loadTasks keeps each task's token totals beside it, by id, not on the Task", async () => {
    const useProjects = await freshStore();
    const row = (id: string, totalTokens: number) => ({
      ...task(id, 'p1'),
      totalTokens,
      totalCostUsd: totalTokens / 1000,
    });
    api['task:list'].mockResolvedValue({ success: true, data: [row('t1', 500), row('t2', 0)] });
    await useProjects.getState().loadTasks('p1');
    const s = useProjects.getState();
    expect(s.tasksByProject.p1![0]).not.toHaveProperty('totalTokens');
    expect(store.selectTokenTotals(s, 't1')).toEqual({ totalTokens: 500, totalCostUsd: 0.5 });
    expect(store.selectTokenTotals(s, 't2')).toEqual({ totalTokens: 0, totalCostUsd: 0 });

    // A reload with the same totals keeps their entries, so their readers stay put.
    const t1Totals = store.selectTokenTotals(s, 't1');
    api['task:list'].mockResolvedValue({ success: true, data: [row('t1', 500)] });
    await useProjects.getState().loadTasks('p1');
    expect(store.selectTokenTotals(useProjects.getState(), 't1')).toBe(t1Totals);
    expect(store.selectTokenTotals(useProjects.getState(), 't2')).toBeUndefined();
  });

  it("applyTokenStats changes the task's totals and leaves its Task, its list and the other totals as they were", async () => {
    const useProjects = await freshStore();
    api['task:list'].mockResolvedValue({
      success: true,
      data: [
        { ...task('t1', 'p1'), totalTokens: 1, totalCostUsd: 0 },
        { ...task('t2', 'p1'), totalTokens: 2, totalCostUsd: 0 },
      ],
    });
    await useProjects.getState().loadTasks('p1');
    const before = useProjects.getState();

    before.applyTokenStats({ taskId: 't2', totalTokens: 999, totalCostUsd: 1.5 });
    const after = useProjects.getState();
    expect(store.selectTokenTotals(after, 't2')).toEqual({ totalTokens: 999, totalCostUsd: 1.5 });
    expect(store.selectTokenTotals(after, 't1')).toBe(store.selectTokenTotals(before, 't1'));
    expect(after.tasksByProject).toBe(before.tasksByProject);

    // The same totals again change nothing.
    after.applyTokenStats({ taskId: 't2', totalTokens: 999, totalCostUsd: 1.5 });
    expect(useProjects.getState()).toBe(after);
  });

  it('loadProjects drops the totals of a project that left the list, and of tasks never loaded', async () => {
    const useProjects = await freshStore();
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1'), proj('p2')] });
    await useProjects.getState().loadProjects();
    for (const projectId of ['p1', 'p2']) {
      api['task:list'].mockResolvedValue({
        success: true,
        data: [{ ...task(`t-${projectId}`, projectId), totalTokens: 5, totalCostUsd: 0 }],
      });
      await useProjects.getState().loadTasks(projectId);
    }
    useProjects.getState().applyTokenStats({ taskId: 'unloaded', totalTokens: 9, totalCostUsd: 0 });

    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1')] });
    await useProjects.getState().loadProjects();
    expect(Object.keys(useProjects.getState().tokenTotals)).toEqual(['t-p1']);
  });

  it('loadTasks lets go of the terminals of a task that disappeared and deselects it', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1'), task('t2', 'p1')] } });
    useProjects.getState().setActiveTask('t1');
    // Deleted elsewhere (the control API): main only says the list changed.
    api['task:list'].mockResolvedValue({ success: true, data: [task('t2', 'p1')] });
    await useProjects.getState().loadTasks('p1');
    expect(released).toEqual([{ taskId: 't1', services: true }]);
    expect(api['pty:clearSnapshot']).toHaveBeenCalledWith('t1');
    expect(useProjects.getState().activeTaskId).toBeNull();
  });

  it('loadTasks lets go of the terminals of a newly archived task, keeping its snapshot', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      tasksByProject: {
        p1: [task('t1', 'p1'), task('t2', 'p1'), task('old', 'p1', { archivedAt: '1' })],
      },
    });
    // Archived elsewhere (the sidebar or the control API): main ended its terminals.
    api['task:list'].mockResolvedValue({
      success: true,
      data: [
        task('t1', 'p1', { archivedAt: '2' }),
        task('t2', 'p1'),
        task('old', 'p1', { archivedAt: '1' }),
      ],
    });
    await useProjects.getState().loadTasks('p1');
    expect(released).toEqual([{ taskId: 't1', services: true }]);
    expect(api['pty:clearSnapshot']).not.toHaveBeenCalledWith('t1');
  });

  it('loadTasks frees the folder of a task archived or deleted in the background', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      tasksByProject: { p1: [task('t1', 'p1'), task('t2', 'p1'), task('t3', 'p1')] },
    });
    api['task:list'].mockResolvedValue({
      success: true,
      data: [task('t1', 'p1', { archivedAt: '2' }), task('t3', 'p1')],
    });
    await useProjects.getState().loadTasks('p1');
    expect(freedFolders.sort()).toEqual(['/p/p1/t1', '/p/p1/t2']);
  });

  it('keeps a folder a live task still uses', async () => {
    const useProjects = await freshStore();
    const shared = { path: '/p/p1', useWorktree: false };
    useProjects.setState({
      tasksByProject: { p1: [task('t1', 'p1', shared), task('t2', 'p1', shared)] },
    });
    api['task:list'].mockResolvedValue({
      success: true,
      data: [task('t1', 'p1', { ...shared, archivedAt: '2' }), task('t2', 'p1', shared)],
    });
    await useProjects.getState().loadTasks('p1');
    expect(freedFolders).toEqual([]);
  });

  it('loadTasks drops a response a newer load overtook, so a new task is not read as deleted', async () => {
    const useProjects = await freshStore();
    let releaseStale!: () => void;
    api['task:list']
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseStale = () => resolve({ success: true, data: [] });
          }),
      )
      .mockResolvedValueOnce({ success: true, data: [task('new', 'p1')] });
    const stale = useProjects.getState().loadTasks('p1');
    await useProjects.getState().loadTasks('p1');
    releaseStale();
    await stale;
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['new']);
    expect(released).toEqual([]);
  });
});

describe('projectsStore reordering', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('reorderProjects sets projects and persists projectOrder', async () => {
    const useProjects = await freshStore();
    useProjects.getState().reorderProjects([proj('p2'), proj('p1')]);
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(JSON.parse(window.localStorage.getItem('projectOrder')!)).toEqual(['p2', 'p1']);
  });

  it('reorderTasks keeps archived tasks appended after the new order', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      tasksByProject: {
        p1: [task('t1', 'p1'), task('t2', 'p1'), task('a1', 'p1', { archivedAt: '9' })],
      },
    });
    useProjects.getState().reorderTasks('p1', [task('t2', 'p1'), task('t1', 'p1')]);
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['t2', 't1', 'a1']);
  });

  describe('with a main task', () => {
    const under = (id: string) => task(id, 'p1', { parentTaskId: 'main' });
    const main = task('main', 'p1');
    const solo = task('solo', 'p1');
    const order = () => store.selectLiveTasks(store.useProjects.getState(), 'p1').map((t) => t.id);
    beforeEach(async () => {
      const useProjects = await freshStore();
      useProjects.setState({ tasksByProject: { p1: [main, solo, under('a'), under('b')] } });
    });

    it('reorders the tasks under it and leaves the top level as it was', () => {
      store.useProjects.getState().reorderTasks('p1', [under('b'), under('a')]);
      expect(order()).toEqual(['main', 'b', 'a', 'solo']);
    });

    it('moves a main task with the tasks under it, and saves the order of all of them', async () => {
      store.useProjects.getState().reorderTasks('p1', [solo, main]);
      expect(order()).toEqual(['solo', 'main', 'a', 'b']);
      await store.useProjects.getState().commitTaskReorder('p1');
      expect(api['task:reorder']).toHaveBeenCalledWith('p1', ['solo', 'main', 'a', 'b']);
    });

    it('drops a dragged task that was deleted meanwhile, and no other', () => {
      store.useProjects.getState().reorderTasks('p1', [under('gone'), under('b'), under('a')]);
      expect(order()).toEqual(['main', 'b', 'a', 'solo']);
    });
  });

  it('commitTaskReorder refetches and toasts on failure', async () => {
    const useProjects = await freshStore();
    api['task:reorder'].mockResolvedValue({ success: false, error: 'boom' });
    api['task:list'].mockResolvedValue({ success: true, data: [task('t1', 'p1')] });
    await useProjects.getState().commitTaskReorder('p1');
    expect(api['task:list']).toHaveBeenCalledWith('p1');
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['t1']);
  });

  // Race #26.
  it('a reorder recovery does not overwrite a newer task list', async () => {
    const useProjects = await freshStore();
    api['task:reorder'].mockResolvedValue({ success: false, error: 'boom' });
    let releaseRefetch!: () => void;
    api['task:list'].mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseRefetch = () => resolve({ success: true, data: [task('t1', 'p1')] });
        }),
    );
    const recovering = useProjects.getState().commitTaskReorder('p1');
    await vi.waitFor(() => expect(api['task:list']).toHaveBeenCalledTimes(1));
    api['task:list'].mockResolvedValueOnce({
      success: true,
      data: [task('t1', 'p1'), task('new', 'p1')],
    });
    await useProjects.getState().loadTasks('p1');
    releaseRefetch();
    await recovering;
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['t1', 'new']);
  });

  it('two overlapping loadProjects: the later list wins', async () => {
    const useProjects = await freshStore();
    let releaseFirst!: () => void;
    api['project:list'].mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = () => resolve({ success: true, data: [proj('old')] });
        }),
    );
    const first = useProjects.getState().loadProjects();
    api['project:list'].mockResolvedValueOnce({
      success: true,
      data: [proj('old'), proj('added')],
    });
    await useProjects.getState().loadProjects();
    releaseFirst();
    await first;
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(['old', 'added']);
  });
});

describe('projectsStore archive/restore/close/update', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  // The list reloads on main's `task:changed` push, not from the action.
  it('archiveTask calls IPC and leaves the reload to the push', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1')] } });
    await useProjects.getState().archiveTask('t1');
    expect(api['task:archive']).toHaveBeenCalledWith('t1', undefined);
    expect(api['task:list']).not.toHaveBeenCalled();
  });

  it('archiveTask marks the task archiving until main answers, and a second archive meanwhile does nothing', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1')] } });
    let answer!: (v: unknown) => void;
    api['task:archive'].mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const first = useProjects.getState().archiveTask('t1');
    await Promise.resolve();
    expect(useProjects.getState().archivingTaskIds).toEqual({ t1: true });
    await useProjects.getState().archiveTask('t1');
    expect(api['task:archive']).toHaveBeenCalledTimes(1);
    answer({ success: true });
    await first;
    expect(useProjects.getState().archivingTaskIds).toEqual({});
  });

  it.each([
    [true, 'archive'],
    [false, 'moveOut'],
  ] as const)(
    'asks once what becomes of the tasks under a main task: box ticked %s, %s',
    async (checked, tasksUnder) => {
      const useProjects = await freshStore();
      const { confirmQueue } = await import('@renderer/platform');
      useProjects.setState({
        tasksByProject: { p1: [task('main', 'p1'), task('a', 'p1', { parentTaskId: 'main' })] },
      });
      const archiving = useProjects.getState().archiveTask('main');
      expect(api['task:archive']).not.toHaveBeenCalled();
      confirmQueue.pending()!.settle({ confirmed: true, checked });
      await archiving;
      expect(api['task:archive']).toHaveBeenCalledWith('main', { tasksUnder });
    },
  );

  it("a protected task's second archive while its confirm is open asks nothing more, and a declined one archives nothing", async () => {
    const useProjects = await freshStore();
    const { confirmQueue } = await import('@renderer/platform');
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1', { protected: true })] } });
    const first = useProjects.getState().archiveTask('t1');
    await Promise.resolve();
    const asked = confirmQueue.pending();
    expect(asked).not.toBeNull();
    await useProjects.getState().archiveTask('t1');
    expect(confirmQueue.pending()).toBe(asked);
    asked!.settle({ confirmed: false, checked: false });
    await first;
    expect(api['task:archive']).not.toHaveBeenCalled();
    expect(useProjects.getState().archivingTaskIds).toEqual({});
  });

  it('archiveTask and restoreTask say why when main refuses', async () => {
    const useProjects = await freshStore();
    const { toast } = await import('@renderer/platform');
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1')] } });
    api['task:archive'].mockResolvedValueOnce({ success: false, error: 'worktree busy' });
    await useProjects.getState().archiveTask('t1');
    expect(toast.failure).toHaveBeenLastCalledWith(
      'Failed to archive task',
      expect.objectContaining({ message: 'worktree busy' }),
    );
    expect(useProjects.getState().archivingTaskIds).toEqual({});
    api['task:restore'].mockResolvedValueOnce({ success: false, error: 'folder taken' });
    await useProjects.getState().restoreTask('t1');
    expect(toast.failure).toHaveBeenLastCalledWith(
      'Failed to restore task',
      expect.objectContaining({ message: 'folder taken' }),
    );
  });

  it('restoreTask tells of a prompt Claude never got, to drop before the task is opened', async () => {
    const useProjects = await freshStore();
    const { confirmQueue, toast } = await import('@renderer/platform');
    const waiting = task('t1', 'p1', { archivedAt: '5', pendingPrompt: 'Fix it.' });
    useProjects.setState({ tasksByProject: { p1: [waiting] } });
    await useProjects.getState().restoreTask('t1');
    expect(toast.info).toHaveBeenLastCalledWith(
      't1 still has a prompt to send',
      expect.objectContaining({ whole: 'Fix it.' }),
    );
    const { action } = vi.mocked(toast.info).mock.lastCall![1]!;
    action!.onClick();
    expect(api['task:dropPendingPrompt']).not.toHaveBeenCalled();
    confirmQueue.pending()!.settle({ confirmed: true, checked: false });
    await vi.waitFor(() =>
      expect(api['task:dropPendingPrompt']).toHaveBeenCalledWith({ taskId: 't1' }),
    );
  });

  it('restoreTask calls IPC and leaves the reload to the push', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1', { archivedAt: '5' })] } });
    await useProjects.getState().restoreTask('t1');
    expect(api['task:restore']).toHaveBeenCalledWith('t1');
    expect(api['task:list']).not.toHaveBeenCalled();
  });

  it('closeTask stops the supervisor session (not just the pty), clears snapshot, and clears active task if it was active', async () => {
    const useProjects = await freshStore();
    useProjects.getState().setActiveTask('t1');
    await useProjects.getState().closeTask('t1');
    // A bare pty:kill only detaches the attach client; sleeping means `claude stop`.
    expect(api['pty:stopSession']).toHaveBeenCalledWith('t1', 'manual');
    expect(api['pty:kill']).not.toHaveBeenCalled();
    expect(api['pty:clearSnapshot']).toHaveBeenCalledWith('t1');
    expect(useProjects.getState().activeTaskId).toBeNull();
  });

  it('closeTask surfaces a failed stop as a toast', async () => {
    const useProjects = await freshStore();
    api['pty:stopSession'].mockResolvedValueOnce({ success: false, error: 'claude stop failed' });
    await useProjects.getState().closeTask('t1');
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'claude stop failed' }),
    );
  });

  it('updateTask sends only the changed key as a patch, never the whole row', async () => {
    const useProjects = await freshStore();
    const updated = task('t1', 'p1', { name: 'renamed' });
    api['task:update'].mockResolvedValue({ success: true, data: updated });
    const result = await useProjects.getState().updateTask(task('t1', 'p1'), { name: 'renamed' });
    expect(result?.name).toBe('renamed');
    expect(api['task:update']).toHaveBeenCalledWith({ taskId: 't1', patch: { name: 'renamed' } });
  });
});

describe('projectsStore delete', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('deleteTask hands the dialog options to main, then clears UI state', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1')],
      tasksByProject: { p1: [task('t1', 'p1', { branchCreatedByDash: true })] },
    });
    useProjects.getState().setActiveTask('t1');
    api['task:list'].mockResolvedValue({ success: true, data: [] });
    const options = {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
      deleteRemoteBranch: false,
    };
    await useProjects
      .getState()
      .deleteTask(task('t1', 'p1', { branchCreatedByDash: true }), options);
    // Worktree removal and branch gating live in main (deleteTask).
    expect(api['task:delete']).toHaveBeenCalledWith('t1', options);
    expect(api['pty:clearSnapshot']).toHaveBeenCalledWith('t1');
    expect(useProjects.getState().activeTaskId).toBeNull();
    // The list reloads on main's `task:changed` push.
    expect(api['task:list']).not.toHaveBeenCalled();
  });

  it('deleteTask keeps the task selected and toasts when main refuses', async () => {
    const useProjects = await freshStore();
    useProjects.getState().setActiveTask('t1');
    api['task:delete'].mockResolvedValueOnce({ success: false, error: 'busy' });
    await useProjects.getState().deleteTask(task('t1', 'p1'), {
      deleteWorktreeDir: true,
      deleteLocalBranch: false,
      deleteRemoteBranch: false,
    });
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'busy' }),
    );
    expect(useProjects.getState().activeTaskId).toBe('t1');
  });

  it('deleteProject has main delete the tasks and project, then clears active and the panes', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1')],
      tasksByProject: { p1: [task('t1', 'p1', { branchCreatedByDash: true })] },
      activeProjectId: 'p1',
    });
    api['project:list'].mockResolvedValue({ success: true, data: [] });
    const opts: DeleteProjectOptions = {
      deleteWorktreeDirs: true,
      deleteLocalBranches: true,
      deleteRemoteBranches: false,
    };
    await useProjects.getState().deleteProject(proj('p1'), opts);
    // Worktree removal and branch gating live in main (deleteProject).
    expect(api['project:delete']).toHaveBeenCalledWith('p1', {
      deleteWorktreeDir: true,
      deleteLocalBranch: true,
      deleteRemoteBranch: false,
    });
    expect(api['pty:clearSnapshot']).toHaveBeenCalledWith('t1');
    expect(useProjects.getState().activeProjectId).toBeNull();
    expect(useProjects.getState().tasksByProject.p1).toBeUndefined();
  });
});

describe('leaving a project with its task open', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  type Store = import('../projectsStore').ProjectsStore;
  /** Each project and task a subscriber sees selected while `act` runs, from p1's t1 on. */
  const selections = async (left: Project[], act: (s: Store) => Promise<unknown>) => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1'), proj('p2')],
      tasksByProject: { p1: [task('t1', 'p1'), task('t2', 'p1')], p2: [task('t3', 'p2')] },
    });
    useProjects.getState().selectTask('p1', 't1');
    api['project:list'].mockResolvedValue({ success: true, data: left });
    const seen = ['p1/t1'];
    const off = useProjects.subscribe((s) => {
      const now = `${s.activeProjectId}/${s.activeTaskId}`;
      if (now !== seen.at(-1)) seen.push(now);
    });
    await act(useProjects.getState());
    off();
    const stored = ['activeProjectId', 'activeTaskId'].map((k) => window.localStorage.getItem(k));
    expect(stored.map(String).join('/')).toBe(seen.at(-1));
    return seen;
  };
  const KEEP: DeleteProjectOptions = {
    deleteWorktreeDirs: false,
    deleteLocalBranches: false,
    deleteRemoteBranches: false,
  };

  it('a created project is shown at once, never the old one without its task', async () => {
    const left = [proj('p1'), proj('p2'), proj('p3')];
    expect(await selections(left, (s) => s.openCreatedProject('p3'))).toEqual(['p1/t1', 'p3/null']);
  });

  it('a deleted project gives way to the first one left at once, never to none', async () => {
    expect(await selections([proj('p2')], (s) => s.deleteProject(proj('p1'), KEEP))).toEqual([
      'p1/t1',
      'p2/null',
    ]);
  });

  it('an archived project gives way to the first one left at once, never without its task', async () => {
    const left = [proj('p1', { archivedAt: '2026-10-12' }), proj('p2')];
    expect(await selections(left, (s) => s.archiveProject('p1'))).toEqual(['p1/t1', 'p2/null']);
  });

  it('archiving another project leaves the open task alone', async () => {
    const left = [proj('p1'), proj('p2', { archivedAt: '2026-10-12' })];
    expect(await selections(left, (s) => s.archiveProject('p2'))).toEqual(['p1/t1']);
  });
});

describe('projectsStore project archive', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('loadProjects keeps archived projects out of the list and drops their tasks', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1')], p2: [task('t2', 'p2')] } });
    api['project:list'].mockResolvedValue({
      success: true,
      data: [proj('p1'), proj('p2', { archivedAt: '2026-10-12' })],
    });
    await useProjects.getState().loadProjects();
    const s = useProjects.getState();
    expect(s.projects.map((p) => p.id)).toEqual(['p1']);
    expect(s.archivedProjects.map((p) => p.id)).toEqual(['p2']);
    expect(Object.keys(s.tasksByProject)).toEqual(['p1']);
  });

  it('archiveProject moves the selection off the archived project', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1'), proj('p2')],
      tasksByProject: { p1: [task('t1', 'p1')], p2: [] },
      activeProjectId: 'p1',
      activeTaskId: 't1',
    });
    api['project:list'].mockResolvedValue({
      success: true,
      data: [proj('p1', { archivedAt: '2026-10-12' }), proj('p2')],
    });
    await useProjects.getState().archiveProject('p1');
    expect(api['project:archive']).toHaveBeenCalledWith('p1');
    const s = useProjects.getState();
    expect(s.activeProjectId).toBe('p2');
    expect(s.activeTaskId).toBeNull();
    expect(s.archivedProjects.map((p) => p.id)).toEqual(['p1']);
  });

  it('archiveProject leaves state alone and toasts when the IPC fails', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['project:archive'].mockResolvedValue({ success: false, error: 'nope' });
    await useProjects.getState().archiveProject('p1');
    expect(useProjects.getState().activeProjectId).toBe('p1');
    expect(api['project:list']).not.toHaveBeenCalled();
  });

  it('restoreProject brings the project back into the list', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [], archivedProjects: [proj('p1', { archivedAt: 'x' })] });
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1')] });
    await useProjects.getState().restoreProject('p1');
    expect(api['project:restore']).toHaveBeenCalledWith('p1');
    expect(useProjects.getState().projects.map((p) => p.id)).toEqual(['p1']);
    expect(useProjects.getState().archivedProjects).toEqual([]);
  });

  it('deleteProject on an archived project fetches its tasks to clean up their panes', async () => {
    const useProjects = await freshStore();
    api['task:list'].mockResolvedValue({ success: true, data: [task('t1', 'p1')] });
    await useProjects.getState().deleteProject(proj('p1', { archivedAt: 'x' }), {
      deleteWorktreeDirs: true,
      deleteLocalBranches: false,
      deleteRemoteBranches: false,
    });
    expect(api['task:list']).toHaveBeenCalledWith('p1');
    expect(api['pty:clearSnapshot']).toHaveBeenCalledWith('t1');
  });

  it('deleteProject keeps the project and toasts when main refuses', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['project:delete'].mockResolvedValueOnce({ success: false, error: 'nope' });
    await useProjects.getState().deleteProject(proj('p1'), {
      deleteWorktreeDirs: false,
      deleteLocalBranches: false,
      deleteRemoteBranches: false,
    });
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'nope' }),
    );
    expect(useProjects.getState().activeProjectId).toBe('p1');
  });
});

describe('projectsStore createTask', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('creates the task in main with the target project, then selects it', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p1'), session: 'deferred' },
    });
    api['task:list'].mockResolvedValue({ success: true, data: [task('t9', 'p1')] });
    const options = {
      kind: 'worktree-new-branch',
      name: 'x',
      baseRef: 'main',
      pushRemote: false,
      permissionMode: 'default',
    } as CreateTaskOptions;
    const ok = await useProjects.getState().createTask(options);
    expect(ok).toBe(true);
    expect(api['task:create']).toHaveBeenCalledWith({ ...options, projectId: 'p1' });
    expect(api['task:create']).toHaveBeenCalledTimes(1);
    expect(useProjects.getState().tasksByProject.p1!.map((t) => t.id)).toEqual(['t9']);
    expect(useProjects.getState().activeTaskId).toBe('t9');
    expect(useProjects.getState().isCreatingTask).toBe(false);
  });

  it("selects the new task only once it is listed, when main's push started a newer load meanwhile", async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p1'), session: 'deferred' },
    });
    let answerOwn!: () => void;
    let answerPush!: () => void;
    api['task:list']
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerOwn = () => resolve({ success: true, data: [task('t9', 'p1')] });
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerPush = () => resolve({ success: true, data: [task('t9', 'p1')] });
          }),
      );
    let listedWhenSelected: string[] | undefined;
    const stop = useProjects.subscribe((s, prev) => {
      if (s.activeTaskId === 't9' && prev.activeTaskId !== 't9') {
        listedWhenSelected = (s.tasksByProject.p1 ?? []).map((t) => t.id);
      }
    });
    const created = useProjects.getState().createTask({ name: 'x' } as CreateTaskOptions);
    await vi.waitFor(() => expect(api['task:list']).toHaveBeenCalledTimes(1));
    // Main's task:changed push reloads before createTask's own load answers,
    // which then lands stale.
    const push = useProjects.getState().loadTasks('p1');
    answerOwn();
    await new Promise((r) => setTimeout(r, 0));
    expect(useProjects.getState().activeTaskId).toBeNull();
    answerPush();
    await Promise.all([created, push]);
    stop();
    expect(listedWhenSelected).toEqual(['t9']);
  });

  it("says once which linked work items main couldn't read, and which it left out", async () => {
    const useProjects = await freshStore();
    const { toast } = await import('@renderer/platform');
    vi.mocked(toast.info).mockClear();
    vi.mocked(toast.warning).mockClear();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p1'), session: 'deferred', unread: [8], refused: [4] },
    });
    api['task:list'].mockResolvedValue({ success: true, data: [task('t9', 'p1')] });
    const item = (id: number) => ({
      provider: 'ado',
      id,
      title: 'x',
      url: 'u',
      type: 'Bug',
      state: 'New',
    });
    await useProjects.getState().createTask({
      kind: 'in-place-no-git',
      name: 'x',
      permissionMode: 'default',
      linkedItems: [item(8), item(4), item(9)],
    } as CreateTaskOptions);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.warning).toHaveBeenCalledWith('Context injected', {
      meta: '#8 #9',
      description:
        "Dash couldn't read the text of #8, so the task has only its title. #4 isn't this project's, so it isn't linked.",
    });
  });

  it("passes the dialog's dashAccess choice through to main", async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p1', { dashAccess: true }), session: 'deferred' },
    });
    await useProjects.getState().createTask({
      kind: 'in-place-no-git',
      name: 'x',
      permissionMode: 'default',
      dashAccess: true,
    } as CreateTaskOptions);
    expect(api['task:create']).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1', dashAccess: true }),
    );
  });

  it('targets the given project over the active one', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1'), proj('p2')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p2'), session: 'deferred' },
    });
    await useProjects
      .getState()
      .createTask({ kind: 'in-place-no-git', name: 'x' } as CreateTaskOptions, 'p2');
    expect(api['task:create']).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p2' }));
    expect(useProjects.getState().activeProjectId).toBe('p2');
  });

  it("goes from another project's task to the new one in one write", async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1'), proj('p2')],
      tasksByProject: { p1: [task('t1', 'p1')], p2: [] },
      activeProjectId: 'p1',
      activeTaskId: 't1',
    });
    api['task:create'].mockResolvedValue({
      success: true,
      data: { task: task('t9', 'p2'), session: 'deferred' },
    });
    api['task:list'].mockResolvedValue({ success: true, data: [task('t9', 'p2')] });
    const selections: string[] = [];
    const off = useProjects.subscribe((s, prev) => {
      if (s.activeProjectId !== prev.activeProjectId || s.activeTaskId !== prev.activeTaskId)
        selections.push(`${s.activeProjectId}/${s.activeTaskId}`);
    });
    await useProjects
      .getState()
      .createTask({ kind: 'in-place-no-git', name: 'x' } as CreateTaskOptions, 'p2');
    off();
    expect(selections).toEqual(['p2/t9']);
  });

  it('returns false and toasts when main fails to create the task', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], activeProjectId: 'p1' });
    api['task:create'].mockResolvedValue({ success: false, error: 'nope' });
    const ok = await useProjects.getState().createTask({
      kind: 'worktree-new-branch',
      name: 'x',
      baseRef: 'main',
      pushRemote: false,
      permissionMode: 'default',
    } as CreateTaskOptions);
    expect(ok).toBe(false);
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'nope' }),
    );
    expect(useProjects.getState().isCreatingTask).toBe(false);
  });

  it('returns false when there is no target project', async () => {
    const useProjects = await freshStore();
    const ok = await useProjects.getState().createTask({
      kind: 'in-place-no-git',
      name: 'x',
      permissionMode: 'default',
    } as CreateTaskOptions);
    expect(ok).toBe(false);
  });
});

describe('projectsStore setDashAccess', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('sets the flag in main and returns the updated task, leaving the reload to the push', async () => {
    const useProjects = await freshStore();
    const updated = task('t1', 'p1', { dashAccess: true });
    api['task:update'].mockResolvedValue({ success: true, data: updated });
    const result = await useProjects.getState().setDashAccess(task('t1', 'p1'), true);
    expect(api['task:update']).toHaveBeenCalledWith({ taskId: 't1', patch: { dashAccess: true } });
    expect(result).toEqual(updated);
    expect(api['task:list']).not.toHaveBeenCalled();
  });

  it('toasts when main refuses', async () => {
    const useProjects = await freshStore();
    api['task:update'].mockResolvedValue({ success: false, error: 'nope' });
    const result = await useProjects.getState().setDashAccess(task('t1', 'p1'), true);
    expect(result).toBeNull();
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'nope' }),
    );
  });
});

describe('projectsStore setFavorite', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  const favorite = (useProjects: Awaited<ReturnType<typeof freshStore>>) =>
    useProjects.getState().tasksByProject.p1!.map((t) => [t.id, t.favorite]);

  it('shows the pin at once and saves it in main', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1'), task('t2', 'p1')] } });
    let resolve!: (v: unknown) => void;
    api['task:update'].mockReturnValue(new Promise((r) => (resolve = r)));
    const done = useProjects.getState().setFavorite(task('t1', 'p1'), true);
    expect(favorite(useProjects)).toEqual([
      ['t1', true],
      ['t2', undefined],
    ]);
    resolve({ success: true, data: task('t1', 'p1', { favorite: true }) });
    await done;
    expect(api['task:update']).toHaveBeenCalledWith({ taskId: 't1', patch: { favorite: true } });
    expect(favorite(useProjects)[0]).toEqual(['t1', true]);
  });

  it('puts it back and toasts when main refuses', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1', { favorite: true })] } });
    const { tasksByProject } = useProjects.getState();
    api['task:update'].mockResolvedValue({ success: false, error: 'nope' });
    api['task:list'].mockResolvedValue({ success: true, data: tasksByProject.p1 });
    // Pressed twice, both refused.
    await Promise.all([
      useProjects.getState().setFavorite(task('t1', 'p1', { favorite: true }), false),
      useProjects.getState().setFavorite(task('t1', 'p1', { favorite: false }), true),
    ]);
    expect(favorite(useProjects)).toEqual([['t1', true]]);
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: 'nope' }),
    );
  });
});

describe('projectsStore setSidebarTab', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  const rendered = task('t1', 'p1', { sidebarTabs: {} });
  const tabs = (useProjects: Awaited<ReturnType<typeof freshStore>>) =>
    useProjects.getState().tasksByProject.p1![0]!.sidebarTabs;

  it('keeps a pick made just before, which the caller has not rendered yet', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [rendered] } });
    api['task:update'].mockReturnValue(new Promise(() => {}));
    void useProjects.getState().setSidebarTab(rendered, 'history', 'hide');
    void useProjects.getState().setSidebarTab(rendered, 'agent', 'hide');
    expect(tabs(useProjects)).toEqual({ history: 'hide', agent: 'hide' });
  });

  it('sends the pick alone, so a list from before the last one builds no pick on its older value', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [rendered] } });
    api['task:update'].mockReturnValue(new Promise(() => {}));
    void useProjects.getState().setSidebarTab(rendered, 'history', 'hide');
    api['task:list'].mockResolvedValue({ success: true, data: [rendered] });
    await useProjects.getState().loadTasks('p1');
    void useProjects.getState().setSidebarTab(rendered, 'agent', undefined);
    expect(api['task:update'].mock.calls.map(([ask]) => ask.patch)).toEqual([
      { sidebarTabs: { history: 'hide' } },
      { sidebarTabs: { agent: null } },
    ]);
  });

  it('puts back the one main refuses, and says so', async () => {
    const useProjects = await freshStore();
    const own = task('t1', 'p1', { sidebarTabs: { history: 'show', prs: 'hide' } });
    useProjects.setState({ tasksByProject: { p1: [own] } });
    api['task:update'].mockResolvedValue({ success: false, error: 'nope' });
    api['task:list'].mockResolvedValue({ success: true, data: [own] });
    await useProjects.getState().setSidebarTab(own, 'history', undefined);
    expect(tabs(useProjects)).toEqual({ history: 'show', prs: 'hide' });
    const { toast } = await import('@renderer/platform');
    expect(toast.failure).toHaveBeenCalled();
  });

  it('ends on what main holds when it refuses two picks of a tab in a row', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [rendered] } });
    api['task:update'].mockResolvedValue({ success: false, error: 'nope' });
    api['task:list'].mockResolvedValue({ success: true, data: [rendered] });
    await Promise.all([
      useProjects.getState().setSidebarTab(rendered, 'history', 'hide'),
      useProjects.getState().setSidebarTab(rendered, 'history', 'show'),
    ]);
    expect(tabs(useProjects)).toEqual({});
  });

  it("puts back the orchestrator's, which no list holds", async () => {
    const useProjects = await freshStore();
    const { useSettings } = await import('@renderer/state/settings');
    useSettings.setState({ orchestratorEnabled: true });
    const own = { project: proj('p0'), task: task('t0', 'p0', { sidebarTabs: {} }) };
    useProjects.setState({ orchestrator: own });
    api['task:update'].mockResolvedValue({ success: false, error: 'nope' });
    api['task:orchestrator'].mockResolvedValue({ success: true, data: own });
    await Promise.all([
      useProjects.getState().setSidebarTab(own.task, 'prs', 'hide'),
      useProjects.getState().setSidebarTab(own.task, 'prs', 'show'),
    ]);
    expect(useProjects.getState().orchestrator!.task.sidebarTabs).toEqual({});
  });
});

// The store says which terminals a task let go of; the terminal module
// disposes them (features/terminal/__tests__/module.test.ts).
describe('projectsStore → terminals', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('deleting a task lets go of its terminals, service tabs included', async () => {
    const useProjects = await freshStore();
    useProjects.setState({ projects: [proj('p1')], tasksByProject: { p1: [task('t1', 'p1')] } });
    await useProjects.getState().deleteTask(task('t1', 'p1'));
    expect(released).toEqual([{ taskId: 't1', services: true }]);
  });

  it('a refused delete lets go of nothing', async () => {
    const useProjects = await freshStore();
    api['task:delete'].mockResolvedValueOnce({ success: false, error: 'no' });
    await useProjects.getState().deleteTask(task('t1', 'p1'));
    expect(released).toEqual([]);
  });

  it("archiving a task lets go of its terminals once main's push reloads the list", async () => {
    const useProjects = await freshStore();
    useProjects.setState({ tasksByProject: { p1: [task('t1', 'p1')] } });
    await useProjects.getState().archiveTask('t1');
    // The action alone leaves the terminals to the reload.
    expect(released).toEqual([]);
    api['task:list'].mockResolvedValue({
      success: true,
      data: [task('t1', 'p1', { archivedAt: '1' })],
    });
    await useProjects.getState().loadTasks('p1');
    expect(released).toEqual([{ taskId: 't1', services: true }]);
  });

  it('putting a task to sleep lets go of its agent and shell terminals, not its service tabs', async () => {
    const useProjects = await freshStore();
    await useProjects.getState().closeTask('t1');
    expect(released).toEqual([{ taskId: 't1', services: false }]);
  });
});

describe('the orchestrator, which no list holds but every lookup finds', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  const capture = vi.fn((_event: string) => Promise.resolve({ success: true }));
  const builtin = proj(ORCHESTRATOR_PROJECT_ID, { path: '/data/orchestrator', isGitRepo: false });
  const own = task(ORCHESTRATOR_TASK_ID, ORCHESTRATOR_PROJECT_ID, {
    path: '/data/orchestrator',
    branch: '',
    useWorktree: false,
  });
  beforeEach(() => {
    api = makeElectronApiMock({
      'task:orchestrator': vi.fn(() =>
        Promise.resolve({
          success: true,
          data: { project: builtin, task: { ...own, totalTokens: 7, totalCostUsd: 0.5 } },
        }),
      ),
      'telemetry:capture': capture,
    });
    capture.mockClear();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it('lands with the project list, apart from it, its totals where every task keeps them', async () => {
    const useProjects = await freshStore();
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1')] });
    await useProjects.getState().loadProjects();
    const s = useProjects.getState();
    expect(s.projects.map((p) => p.id)).toEqual(['p1']);
    expect(s.orchestrator).toEqual({ project: builtin, task: own });
    expect(s.tokenTotals[ORCHESTRATOR_TASK_ID]).toEqual({ totalTokens: 7, totalCostUsd: 0.5 });
  });

  it('is found by id, by path and as the active selection, and has no git', async () => {
    const useProjects = await freshStore();
    useProjects.setState({
      projects: [proj('p1')],
      tasksByProject: { p1: [task('t1', 'p1')] },
      orchestrator: { project: builtin, task: own },
      activeProjectId: ORCHESTRATOR_PROJECT_ID,
      activeTaskId: ORCHESTRATOR_TASK_ID,
    });
    const s = useProjects.getState();
    expect(store.selectTaskById(s, ORCHESTRATOR_TASK_ID)).toBe(own);
    expect(store.selectTaskByPath(s, '/data/orchestrator')).toBe(own);
    expect(store.selectActiveTask(s)).toBe(own);
    expect(store.selectActiveProject(s)).toBe(builtin);
    expect(store.selectProjectById(s, ORCHESTRATOR_PROJECT_ID)).toBe(builtin);
    expect(store.selectProjectById(s, 'p1')?.id).toBe('p1');
    expect(store.selectAllTasks(s).map((t) => t.id)).toEqual(['t1', ORCHESTRATOR_TASK_ID]);
    expect(store.selectProjectHasGit(s, ORCHESTRATOR_PROJECT_ID)).toBe(false);
    expect(store.selectLiveTasks(s, ORCHESTRATOR_PROJECT_ID)).toEqual([]);
  });

  it('keeps a selection of it when the project list lands', async () => {
    const useProjects = await freshStore();
    api['project:list'].mockResolvedValue({ success: true, data: [proj('p1')] });
    useProjects.setState({ activeProjectId: ORCHESTRATOR_PROJECT_ID });
    await useProjects.getState().loadProjects();
    expect(useProjects.getState().activeProjectId).toBe(ORCHESTRATOR_PROJECT_ID);
  });

  it('lands none while its setting is off', async () => {
    const useProjects = await freshStore();
    const { useSettings } = await import('@renderer/state/settings');
    useSettings.getState().setOrchestratorEnabled(false);
    await useProjects.getState().loadOrchestrator();
    expect(useProjects.getState().orchestrator).toBeNull();
  });

  it("moving to or from it is no switch between the person's projects", async () => {
    const useProjects = await freshStore();
    const switches = () => capture.mock.calls.filter(([event]) => event === 'project_switched');
    useProjects.getState().setActiveProject('p1');
    useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
    useProjects.getState().setActiveProject('p1');
    expect(switches()).toHaveLength(0);
    useProjects.getState().setActiveProject('p2');
    expect(switches()).toHaveLength(1);
  });
});
