import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import type { SupervisorSession } from '@shared/supervisor';
import type { LeftBehind } from '@shared/systemHealth';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';

// The task lifecycle's mutations on the real SQLite schema (in memory), so a test
// sees what the row keeps, not what a fake databaseService chose to.
let raw: Database.Database;
vi.mock('@main/db/appDatabase', () => ({ openAppDatabase: () => raw }));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

const m = vi.hoisted(() => ({
  sessions: [] as Array<Partial<SupervisorSession>>,
  stopTaskSession: vi.fn(async (_id: string, _reason: string) => {}),
  sessionProcesses: vi.fn(async (_id: string): Promise<object> => ({ processes: [], apart: [] })),
  endSurvivors: vi.fn(async (_started: object): Promise<LeftBehind | null> => null),
  toast: vi.fn(),
  mayRun: vi.fn((_job: { id: string } | null) => false),
  killPtyAwait: vi.fn(async (_id: string) => {}),
  gitDirs: vi.fn((_dir: string): { gitDir: string; commonDir: string } | null => null),
  getBranch: vi.fn(async (_dir: string): Promise<string | null> => null),
  capture: vi.fn(),
  refreshSettings: vi.fn(),
  portsWatcher: { followTask: vi.fn(), unwatch: vi.fn() },
}));
vi.mock('@main/services/session', () => ({
  supervisorService: { refresh: async () => m.sessions, mayRun: m.mayRun },
  setTaskSession: (id: string, s: { jobId: string; sessionId: string | null }) =>
    databaseService.setTaskSession(id, s),
  taskSessionService: {
    stop: async (id: string, reason: string, beforeStop?: () => Promise<void>) => {
      await beforeStop?.();
      await m.stopTaskSession(id, reason);
    },
    refreshSettings: m.refreshSettings,
  },
  ptyRegistry: { kill: m.killPtyAwait },
}));
vi.mock('@main/services/git', () => ({
  getCurrentBranch: m.getBranch,
  gitDirs: m.gitDirs,
}));
vi.mock('@main/services/telemetry', () => ({ telemetryService: { capture: m.capture } }));
vi.mock('@main/services/worktree', () => ({ worktreeService: {} }));
vi.mock('@main/services/health', () => ({
  systemHealthService: { sessionProcesses: m.sessionProcesses, endSurvivors: m.endSurvivors },
}));
vi.mock('@main/utils/toast', () => ({ toastRenderer: m.toast }));
vi.mock('@main/services/forge', () => ({
  postGithubBranchComment: async () => {},
  postAdoBranchComment: vi.fn(),
  connectionConfigService: { getAdoAccess: () => null },
}));
vi.mock('@main/services/ports', () => ({
  setupTaskPorts: vi.fn(),
  portsConfigWatcher: m.portsWatcher,
}));
vi.mock('@main/services/projects', () => ({ loadWorkspaceConfig: () => null }));

import { databaseService } from '@main/db';
import {
  adoptSession,
  archiveProject,
  linkTaskItems,
  restoreProject,
  updateTask,
} from '../taskLifecycle';
import { taskEvents, type TaskChangedEvent } from '../taskEvents';
import { buildTaskContext } from '@shared/taskContext';

const changed: string[] = [];
taskEvents.on('task-changed', (e: TaskChangedEvent) => changed.push(e.projectId));

const linkedItems = [{ provider: 'github' as const, id: 7, title: 'Login bug', url: 'u' }];

function seedTask(over: Partial<Parameters<typeof databaseService.saveTask>[0]> = {}) {
  return databaseService.saveTask({
    projectId: 'p1',
    name: 'fix-login',
    branch: 'fix-login',
    path: '/repo/wt',
    linkedItems,
    ...over,
  });
}

beforeEach(() => {
  databaseService.close();
  raw = new Database(':memory:');
  databaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'app', '/repo')`).run();
  changed.length = 0;
  m.sessions = [];
  vi.clearAllMocks();
  m.gitDirs.mockReturnValue(null);
  m.getBranch.mockResolvedValue(null);
});

describe('updateTask', () => {
  it('renames a task and keeps its linked items, branch and folder', () => {
    const task = seedTask();
    const saved = updateTask(task.id, { name: 'renamed' });
    expect(saved).toMatchObject({
      name: 'renamed',
      linkedItems,
      branch: 'fix-login',
      path: '/repo/wt',
    });
    expect(databaseService.getTask(task.id)).toMatchObject({ name: 'renamed', linkedItems });
    expect(changed).toEqual(['p1']);
  });

  it('keeps an item dashctl linked after the renderer loaded the task', () => {
    const task = seedTask({ linkedItems: null });
    linkTaskItems(task.id, linkedItems);
    updateTask(task.id, { model: 'opus', permissionMode: 'acceptEdits' });
    expect(databaseService.getTask(task.id)).toMatchObject({
      model: 'opus',
      permissionMode: 'acceptEdits',
      linkedItems,
    });
  });

  it('writes the flags and launch options a patch gives in one go', () => {
    const task = seedTask();
    updateTask(task.id, { protected: true, launchOptions: { effort: 'high' } });
    expect(databaseService.getTask(task.id)).toMatchObject({ protected: true, effort: 'high' });
  });

  it('refuses invalid launch options before writing anything beside them', () => {
    const task = seedTask();
    expect(() =>
      updateTask(task.id, { favorite: true, launchOptions: { addDirs: ['relative'] } }),
    ).toThrow(
      expect.objectContaining({ code: 'VALIDATION', message: expect.stringMatching(/^Folders:/) }),
    );
    expect(databaseService.getTask(task.id)?.favorite).toBe(false);
    expect(changed).toEqual([]);
  });

  it('refuses an empty patch and an unknown task, and emits nothing', () => {
    const task = seedTask();
    expect(() => updateTask(task.id, {})).toThrow(expect.objectContaining({ code: 'VALIDATION' }));
    expect(() => updateTask('gone', { favorite: true })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(changed).toEqual([]);
  });
});

describe('linkTaskItems', () => {
  it('rewrites the settings file for an item newly linked, and only then', () => {
    const task = seedTask({ linkedItems: null });
    linkTaskItems(task.id, linkedItems);
    expect(m.refreshSettings).toHaveBeenCalledWith(task.id);
    m.refreshSettings.mockClear();
    linkTaskItems(task.id, linkedItems);
    expect(m.refreshSettings).not.toHaveBeenCalled();
  });

  it('replaces an item linked without its text with the one read now, and its context with it', () => {
    const listed = {
      provider: 'ado' as const,
      id: 9,
      title: 'Old',
      url: 'u',
      type: 'Bug',
      state: 'New',
    };
    const task = seedTask({ linkedItems: [{ ...listed, textUnread: true }, ...linkedItems] });
    databaseService.setTaskContextPrompt(
      task.id,
      buildTaskContext(null, [{ ...listed, textUnread: true }, ...linkedItems]),
    );
    const read = { ...listed, title: 'Read', description: 'Why it matters' };
    linkTaskItems(task.id, [read]);
    const saved = databaseService.getTask(task.id)!;
    expect(saved.linkedItems).toEqual([read, ...linkedItems]);
    expect(saved.contextPrompt).toBe(buildTaskContext(null, [read, ...linkedItems]));
    expect(m.refreshSettings).toHaveBeenCalledWith(task.id);
  });
});

/** Lets what goes on after a request finish. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('archiveProject and restoreProject', () => {
  it('ends what each live session left running, once the project is archived, without holding that up', async () => {
    const live = seedTask({ name: 'live', path: '/repo/a' });
    databaseService.setTaskSession(live.id, { jobId: 'j1', sessionId: null });
    const started = { processes: [{ pid: 7 }], apart: [] };
    m.sessionProcesses.mockResolvedValueOnce(started);
    let archivedAt: unknown = null;
    m.endSurvivors.mockImplementationOnce(() => {
      archivedAt = databaseService.getListedProjects()[0]?.archivedAt;
      return new Promise(() => {});
    });
    await archiveProject('p1');
    expect(m.sessionProcesses).toHaveBeenCalledWith(live.id, null);
    expect(m.endSurvivors).toHaveBeenCalledWith(started);
    expect(archivedAt).toBeTruthy();
    expect(m.toast).not.toHaveBeenCalled();
  });

  it('says so when a session that may run would not stop, by what Claude Code last listed', async () => {
    const live = seedTask({ name: 'live', path: '/repo/a' });
    databaseService.setTaskSession(live.id, { jobId: 'j1', sessionId: null });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    m.sessionProcesses.mockResolvedValue(null as never);
    for (const mayRun of [true, false]) {
      m.toast.mockClear();
      m.mayRun.mockImplementationOnce((job) => job?.id === 'j1' && mayRun);
      m.stopTaskSession.mockRejectedValueOnce(new Error('no answer'));
      await archiveProject('p1');
      await flush();
      expect(m.toast).toHaveBeenCalledTimes(mayRun ? 1 : 0);
    }
    m.sessionProcesses.mockResolvedValue({ processes: [], apart: [] });
  });

  it('says once for all its tasks what may still run, once every one has ended', async () => {
    for (const name of ['one', 'two', 'three']) {
      const task = seedTask({ name, path: `/repo/${name}` });
      databaseService.setTaskSession(task.id, { jobId: name, sessionId: null });
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    m.toast.mockClear();
    m.endSurvivors
      .mockResolvedValueOnce({ processes: [{ pid: 7, command: 'vite' }], reason: 'Why 7.' })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ processes: [{ pid: 8, command: 'vite' }], reason: 'Why 8.' });
    await archiveProject('p1');
    await flush();
    expect(m.toast).toHaveBeenCalledOnce();
    const [told] = m.toast.mock.calls[0]!;
    expect(told).toMatchObject({ kind: 'warning', key: 'left-running:p1', lasting: true });
    expect(told.description).toMatch(
      /^(\w+): vite \(pid 7\), (\w+): vite \(pid 8\)\. \1: Why 7\. \2: Why 8\.$/,
    );
  });

  it('puts the live sessions to sleep, archives the project, and restores it as it was', async () => {
    const live = seedTask({ name: 'live', path: '/repo/a' });
    databaseService.setTaskSession(live.id, { jobId: 'j1', sessionId: null });
    const asleep = seedTask({ name: 'asleep', path: '/repo/b' });
    const archived = seedTask({ name: 'archived', path: '/repo/c' });
    databaseService.setTaskSession(archived.id, { jobId: 'j2', sessionId: null });
    databaseService.archiveTask(archived.id);

    await archiveProject('p1');
    expect(m.stopTaskSession.mock.calls).toEqual([[live.id, 'project_archived']]);
    expect(databaseService.getListedProjects()[0]?.archivedAt).toBeTruthy();

    // Its tasks' ports.json watches close with it, as at boot, and come back with it.
    const ids = [live.id, asleep.id, archived.id];
    expect(m.portsWatcher.unwatch.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
    restoreProject('p1');
    expect(m.portsWatcher.followTask.mock.calls.map(([t]) => t.id).sort()).toEqual([...ids].sort());
    expect(databaseService.getListedProjects()[0]?.archivedAt).toBeNull();
    expect(databaseService.getTask(archived.id)?.archivedAt).toBeTruthy();
    expect(m.capture.mock.calls.map(([event]) => event)).toEqual([
      'project_archived',
      'project_restored',
    ]);
  });
});

describe('adoptSession', () => {
  const job = { home: 'default', jobId: 'job-1' };
  const session = { home: 'default', id: 'job-1', cwd: '/repo/wt', name: 'spike', sessionId: 's1' };

  it('makes the session a task at its cwd, on its branch, and announces it', async () => {
    m.sessions = [session];
    m.gitDirs.mockReturnValue({ gitDir: '/repo/.git/worktrees/wt', commonDir: '/repo/.git' });
    m.getBranch.mockResolvedValue('spike-branch');
    const task = await adoptSession('p1', job);
    expect(task).toMatchObject({
      projectId: 'p1',
      name: 'spike',
      path: '/repo/wt',
      branch: 'spike-branch',
      useWorktree: true,
      jobId: 'job-1',
      sessionId: 's1',
    });
    expect(changed).toEqual(['p1']);
    expect(m.capture).toHaveBeenCalledWith('session_adopted');
    expect(m.portsWatcher.followTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: task.id, path: '/repo/wt', useWorktree: true }),
    );
  });

  it('adopts a session in a plain folder in place, with no branch', async () => {
    m.sessions = [{ ...session, name: '' }];
    const task = await adoptSession('p1', job);
    expect(task).toMatchObject({ name: 'session job-1', branch: '', useWorktree: false });
    expect(m.getBranch).not.toHaveBeenCalled();
  });

  it('refuses a session no longer listed, or one a task already owns', async () => {
    await expect(adoptSession('p1', job)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    m.sessions = [session];
    await adoptSession('p1', job);
    await expect(adoptSession('p1', job)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(databaseService.getTasks('p1')).toHaveLength(1);
  });

  it('takes a job of another home for another job, whatever its id', async () => {
    m.sessions = [session];
    await adoptSession('p1', job);
    const second = { ...session, home: '/srv/second', cwd: '/repo/other' };
    m.sessions = [session, second];
    const task = await adoptSession('p1', { ...job, home: '/srv/second' });
    expect(task.path).toBe('/repo/other');
    expect(m.killPtyAwait).toHaveBeenLastCalledWith('session:job-1:/srv/second');
  });

  it("refuses a session into the orchestrator's project, which holds only the orchestrator", async () => {
    raw
      .prepare(`INSERT INTO projects (id, name, path) VALUES (?, 'Orchestrator', '/data')`)
      .run(ORCHESTRATOR_PROJECT_ID);
    m.sessions = [session];
    await expect(adoptSession(ORCHESTRATOR_PROJECT_ID, job)).rejects.toThrow(
      "Dash's orchestrator's project holds only the orchestrator",
    );
    expect(databaseService.getTasks(ORCHESTRATOR_PROJECT_ID)).toEqual([]);
    expect(m.killPtyAwait).not.toHaveBeenCalled();
  });
});
