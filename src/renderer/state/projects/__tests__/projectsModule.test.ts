import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { Project, Task } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import '@renderer/state/projects';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const proj = (id: string, over: Partial<Project> = {}): Project =>
  ({ id, name: id, path: `/p/${id}`, isGitRepo: true, gitRemote: null, ...over }) as Project;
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose on purpose: each test answers the bridge its own way
type Fn = ReturnType<typeof vi.fn<(...args: any[]) => any>>;
let api: Record<
  | 'project:list'
  | 'task:list'
  | 'task:orchestrator'
  | 'ado:checkConfigured'
  | 'git:listBranches'
  | 'git:listKnownBranches'
  | 'github:checkAvailable',
  Fn
>;
let stop: (() => void) | null = null;

/** Main's state, as getProjects and getTasks answer it. */
let projects: Project[];
let tasks: Record<string, Task[]>;

async function boot() {
  vi.resetModules();
  const platform = await import('@renderer/platform');
  const { projectsModule, useProjects, ghLogin, adoConfigured, knownBranches } =
    await import('@renderer/state/projects');
  const { useSettings } = await import('@renderer/state/settings');
  // Ahead of the module's own rules, which could settle a passing state before a later one saw it.
  const selections: string[] = [];
  useProjects.subscribe((s) => {
    const now = `${s.activeProjectId}/${s.activeTaskId}`;
    if (now !== selections.at(-1)) selections.push(now);
  });
  stop = platform.runInit(projectsModule.init);
  const settled = () =>
    vi.waitFor(() => expect(useProjects.getState().projects).toHaveLength(projects.length));
  await settled();
  await vi.waitFor(() =>
    expect(Object.keys(useProjects.getState().tasksByProject)).toHaveLength(projects.length),
  );
  return {
    bus: platform.bus,
    useProjects,
    useSettings,
    ghLogin,
    adoConfigured,
    knownBranches,
    /** Each project and task a subscriber saw selected, in order. */
    selections,
  };
}

beforeEach(() => {
  projects = [proj('p1'), proj('p2')];
  tasks = { p1: [task('t1', 'p1'), task('t2', 'p1')], p2: [task('t3', 'p2')] };
  api = makeElectronApiMock() as unknown as typeof api;
  api['project:list'] = vi.fn(() => Promise.resolve({ success: true, data: projects }));
  api['task:list'] = vi.fn((id: string) =>
    Promise.resolve({ success: true, data: tasks[id] ?? [] }),
  );
  api['ado:checkConfigured'] = vi.fn(() => Promise.resolve({ success: true, data: false }));
  api['git:listBranches'] = vi.fn(() => Promise.resolve({ success: true, data: [] }));
  api['git:listKnownBranches'] = vi.fn(() => Promise.resolve({ success: true, data: [] }));
  api['github:checkAvailable'] = vi.fn(() => Promise.resolve({ success: true, data: true }));
  installWindow(api as unknown as ReturnType<typeof makeElectronApiMock>);
});
afterEach(() => {
  stop?.();
  stop = null;
  resetWindow();
});

describe('projectsModule', () => {
  it('loads the projects, then each one’s tasks once', async () => {
    const { ghLogin } = await boot();
    expect(api['task:list'].mock.calls.map(([id]) => id).sort()).toEqual(['p1', 'p2']);
    await vi.waitFor(() => expect(ghLogin.get('app').data).toBe(true));
  });

  it('task:changed reloads that project only, and only if it is listed', async () => {
    const { bus } = await boot();
    api['task:list'].mockClear();
    bus.emit('task:changed', { projectId: 'p2' });
    bus.emit('task:changed', { projectId: 'archived' });
    expect(api['task:list'].mock.calls).toEqual([['p2']]);
  });

  it('reads the lists again as an account is added: main then names the one a task is on', async () => {
    const { bus, useProjects } = await boot();
    tasks.p1 = [task('t1', 'p1', { sessionHome: 'default' })];
    bus.emit('accounts:changed', { count: 2 });
    await vi.waitFor(() =>
      expect(useProjects.getState().tasksByProject.p1![0]!.sessionHome).toBe('default'),
    );
  });

  it('project:changed reloads the list and keeps the active project', async () => {
    const { bus, useProjects } = await boot();
    useProjects.getState().setActiveProject('p2');
    projects = [...projects, proj('p3')];
    tasks.p3 = [];
    api['task:list'].mockClear();
    bus.emit('project:changed', { projectId: 'p1' });
    await vi.waitFor(() => expect(useProjects.getState().projects).toHaveLength(3));
    expect(useProjects.getState().activeProjectId).toBe('p2');
    // Only the new project's tasks load.
    await vi.waitFor(() => expect(api['task:list'].mock.calls).toEqual([['p3']]));
  });

  it('a project whose first task load failed loads again when the list next changes', async () => {
    api['task:list'].mockImplementation((id: string) =>
      Promise.resolve(id === 'p2' ? { success: false } : { success: true, data: tasks[id] }),
    );
    vi.resetModules();
    const platform = await import('@renderer/platform');
    const { projectsModule, useProjects } = await import('@renderer/state/projects');
    stop = platform.runInit(projectsModule.init);
    await vi.waitFor(() => expect(useProjects.getState().tasksByProject.p1).toBeDefined());
    expect(useProjects.getState().tasksByProject.p2).toBeUndefined();
    api['task:list'].mockImplementation((id: string) =>
      Promise.resolve({ success: true, data: tasks[id] ?? [] }),
    );
    api['task:list'].mockClear();
    projects = [...projects, proj('p3')];
    tasks.p3 = [];
    platform.bus.emit('project:changed', { projectId: 'p1' });
    await vi.waitFor(() => expect(useProjects.getState().tasksByProject.p2).toEqual(tasks.p2));
    expect(api['task:list'].mock.calls.map(([id]) => id).sort()).toEqual(['p2', 'p3']);
  });

  it('renaming a project reloads no tasks', async () => {
    const { bus, useProjects } = await boot();
    projects = [proj('p1', { name: 'renamed' }), projects[1]!];
    api['task:list'].mockClear();
    bus.emit('project:changed', { projectId: 'p1' });
    await vi.waitFor(() => expect(useProjects.getState().projects[0]!.name).toBe('renamed'));
    expect(api['task:list']).not.toHaveBeenCalled();
  });

  it('app:focusTask selects the task and its project', async () => {
    const { bus, useProjects } = await boot();
    bus.emit('app:focusTask', { taskId: 't3', projectId: 'p2' });
    expect(useProjects.getState().activeProjectId).toBe('p2');
    expect(useProjects.getState().activeTaskId).toBe('t3');
  });

  it("wizard:migrated loads the project's tasks, then selects the new task", async () => {
    const { bus, useProjects } = await boot();
    tasks.p2 = [...tasks.p2!, task('moved', 'p2')];
    bus.emit('wizard:migrated', { fromTaskId: 't3', toTaskId: 'moved', projectId: 'p2' });
    await vi.waitFor(() => expect(useProjects.getState().activeTaskId).toBe('moved'));
    expect(useProjects.getState().activeProjectId).toBe('p2');
    expect(useProjects.getState().tasksByProject.p2!.map((t) => t.id)).toContain('moved');
  });

  it("wizard:migrated goes from another project's task to the new one in one write", async () => {
    const { bus, useProjects } = await boot();
    useProjects.getState().selectTask('p1', 't1');
    tasks.p2 = [...tasks.p2!, task('moved', 'p2')];
    const selections: string[] = [];
    const off = useProjects.subscribe((s, prev) => {
      if (s.activeProjectId !== prev.activeProjectId || s.activeTaskId !== prev.activeTaskId)
        selections.push(`${s.activeProjectId}/${s.activeTaskId}`);
    });
    bus.emit('wizard:migrated', { fromTaskId: 't3', toTaskId: 'moved', projectId: 'p2' });
    await vi.waitFor(() => expect(useProjects.getState().activeTaskId).toBe('moved'));
    off();
    expect(selections).toEqual(['p2/moved']);
  });

  it('selecting a task clears its unseen mark', async () => {
    const { useProjects, useSettings } = await boot();
    useSettings.getState().setUnseenTaskIds(new Set(['t1', 't2']));
    useProjects.getState().setActiveTask('t1');
    expect([...useSettings.getState().unseenTaskIds]).toEqual(['t2']);
  });

  it('the rotation order forgets a task that is gone', async () => {
    const { bus, useProjects, useSettings } = await boot();
    useSettings.getState().setRotationOrder(['t2', 't1']);
    tasks.p1 = [task('t1', 'p1')];
    bus.emit('task:changed', { projectId: 'p1' });
    await vi.waitFor(() => expect(useProjects.getState().tasksByProject.p1).toHaveLength(1));
    expect(useSettings.getState().rotationOrder).toEqual(['t1']);
  });

  it('a task that vanished or was archived is deselected only after every project has loaded', async () => {
    // The stored selection is a task that no longer exists.
    window.localStorage.setItem('activeTaskId', 'gone');
    let releaseP2!: () => void;
    api['task:list'] = vi.fn((id: string) =>
      id === 'p2'
        ? new Promise((resolve) => (releaseP2 = () => resolve({ success: true, data: tasks.p2 })))
        : Promise.resolve({ success: true, data: tasks[id] }),
    );
    vi.resetModules();
    const platform = await import('@renderer/platform');
    const { projectsModule, useProjects } = await import('@renderer/state/projects');
    stop = platform.runInit(projectsModule.init);
    await vi.waitFor(() => expect(useProjects.getState().tasksByProject.p1).toBeDefined());
    expect(useProjects.getState().activeTaskId).toBe('gone');
    releaseP2();
    await vi.waitFor(() => expect(useProjects.getState().activeTaskId).toBeNull());

    useProjects.getState().setActiveTask('t1');
    tasks.p1 = [task('t1', 'p1', { archivedAt: '1' }), task('t2', 'p1')];
    await useProjects.getState().loadTasks('p1');
    expect(useProjects.getState().activeTaskId).toBeNull();
  });

  it('prefetches the active project’s ADO config and local branches, never fetching', async () => {
    const { useProjects, adoConfigured, knownBranches } = await boot();
    const known = { branches: [{ name: 'main', ref: 'main' }], defaultBranch: null };
    api['ado:checkConfigured'].mockResolvedValue({ success: true, data: true });
    api['git:listKnownBranches'].mockResolvedValue({ success: true, data: known });
    useProjects.getState().setActiveProject('p2');
    expect(api['ado:checkConfigured']).toHaveBeenLastCalledWith('p2', false);
    expect(api['git:listKnownBranches']).toHaveBeenLastCalledWith('/p/p2');
    expect(api['git:listBranches']).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(adoConfigured.get('p2').data).toBe(true));
    expect(knownBranches.get('/p/p2').data).toEqual(known);
  });

  it('reads them again on a switch back, keeping what it knew meanwhile', async () => {
    const { useProjects, knownBranches } = await boot();
    const known = { branches: [{ name: 'main', ref: 'main' }], defaultBranch: null };
    api['git:listKnownBranches'].mockResolvedValue({ success: true, data: known });
    useProjects.getState().setActiveProject('p2');
    await vi.waitFor(() => expect(knownBranches.get('/p/p2').data).toEqual(known));
    useProjects.getState().setActiveProject('p1');
    api['git:listKnownBranches'].mockClear();
    api['git:listKnownBranches'].mockReturnValueOnce(new Promise(() => {}));
    useProjects.getState().setActiveProject('p2');
    expect(api['git:listKnownBranches']).toHaveBeenCalledWith('/p/p2');
    expect(knownBranches.get('/p/p2')).toMatchObject({ data: known, status: 'ready' });
  });

  it("writes main's token push into that task's totals, leaving its Task alone", async () => {
    const { bus, useProjects } = await boot();
    const before = useProjects.getState().tasksByProject.p1;
    bus.emit('tokenStats:totals', { taskId: 't2', totalTokens: 999, totalCostUsd: 1.5 });
    expect(useProjects.getState().tokenTotals.t2).toEqual({ totalTokens: 999, totalCostUsd: 1.5 });
    expect(useProjects.getState().tasksByProject.p1).toBe(before);
  });

  describe('the orchestrator', () => {
    const builtin = proj(ORCHESTRATOR_PROJECT_ID, { isGitRepo: false });
    const own = (over: Partial<Task> = {}) =>
      task(ORCHESTRATOR_TASK_ID, ORCHESTRATOR_PROJECT_ID, over);
    beforeEach(() => {
      api['task:orchestrator'] = vi.fn(() =>
        Promise.resolve({ success: true, data: { project: builtin, task: own() } }),
      );
    });

    it('a reload comes back on it, though no project list holds it', async () => {
      window.localStorage.setItem('activeProjectId', ORCHESTRATOR_PROJECT_ID);
      window.localStorage.setItem('activeTaskId', ORCHESTRATOR_TASK_ID);
      const { useProjects } = await boot();
      const s = useProjects.getState();
      expect(s.activeProjectId).toBe(ORCHESTRATOR_PROJECT_ID);
      expect(s.activeTaskId).toBe(ORCHESTRATOR_TASK_ID);
      expect(s.projects.map((p) => p.id)).toEqual(['p1', 'p2']);
      expect(Object.keys(s.tasksByProject).sort()).toEqual(['p1', 'p2']);
      expect(api['task:list']).not.toHaveBeenCalledWith(ORCHESTRATOR_PROJECT_ID);
    });

    it('task:changed for it reads it again, never a task list', async () => {
      const { bus, useProjects } = await boot();
      api['task:list'].mockClear();
      api['task:orchestrator'].mockResolvedValue({
        success: true,
        data: { project: builtin, task: own({ name: 'renamed' }) },
      });
      bus.emit('task:changed', { projectId: ORCHESTRATOR_PROJECT_ID });
      await vi.waitFor(() =>
        expect(useProjects.getState().orchestrator?.task.name).toBe('renamed'),
      );
      expect(api['task:list']).not.toHaveBeenCalled();
    });

    const expectSelected = (
      useProjects: Awaited<ReturnType<typeof boot>>['useProjects'],
      projectId: string | null,
      taskId: string | null,
    ) => {
      const s = useProjects.getState();
      expect([s.activeProjectId, s.activeTaskId]).toEqual([projectId, taskId]);
      expect([
        window.localStorage.getItem('activeProjectId'),
        window.localStorage.getItem('activeTaskId'),
      ]).toEqual([projectId, taskId]);
    };
    const loaded = (useProjects: Awaited<ReturnType<typeof boot>>['useProjects']) =>
      vi.waitFor(() => expect(useProjects.getState().orchestrator).not.toBeNull());

    const OWN = `${ORCHESTRATOR_PROJECT_ID}/${ORCHESTRATOR_TASK_ID}`;

    it('put to sleep while open, the first project shows at once, never its own without it', async () => {
      const { useProjects, selections } = await boot();
      await loaded(useProjects);
      useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
      await useProjects.getState().closeTask(ORCHESTRATOR_TASK_ID);
      expect(selections.slice(-2)).toEqual([OWN, 'p1/null']);
      expectSelected(useProjects, 'p1', null);
    });

    it('picked from a project overview, it and its project are selected', async () => {
      const { useProjects } = await boot();
      await loaded(useProjects);
      useProjects.getState().setActiveProject('p2');
      useProjects.getState().setActiveTask(null);
      useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
      expectSelected(useProjects, ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
    });

    it('picked with no project at all, it and its project are selected', async () => {
      projects = [];
      tasks = {};
      const { useProjects } = await boot();
      await loaded(useProjects);
      useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
      expectSelected(useProjects, ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
    });

    it('app:focusTask from a project overview selects it and its project', async () => {
      const { bus, useProjects } = await boot();
      await loaded(useProjects);
      useProjects.getState().setActiveProject('p2');
      useProjects.getState().setActiveTask(null);
      bus.emit('app:focusTask', {
        taskId: ORCHESTRATOR_TASK_ID,
        projectId: ORCHESTRATOR_PROJECT_ID,
      });
      expectSelected(useProjects, ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
    });

    it('its setting turned off with no project at all clears the selection', async () => {
      projects = [];
      tasks = {};
      const { useProjects, useSettings } = await boot();
      await loaded(useProjects);
      useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
      useSettings.getState().setOrchestratorEnabled(false);
      await vi.waitFor(() => expect(useProjects.getState().orchestrator).toBeNull());
      expectSelected(useProjects, null, null);
    });

    it('its setting turned off takes it away and deselects it; on, it comes back', async () => {
      const { useProjects, useSettings, selections } = await boot();
      await loaded(useProjects);
      useProjects.getState().selectTask(ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID);
      useSettings.getState().setOrchestratorEnabled(false);
      await vi.waitFor(() => expect(useProjects.getState().orchestrator).toBeNull());
      expect(selections.slice(-2)).toEqual([OWN, 'p1/null']);
      expectSelected(useProjects, 'p1', null);
      useSettings.getState().setOrchestratorEnabled(true);
      await vi.waitFor(() => expect(useProjects.getState().orchestrator).not.toBeNull());
    });
  });

  it('teardown stops listening', async () => {
    const { bus } = await boot();
    stop!();
    stop = null;
    expect(bus.counts()).toEqual({});
  });
});
