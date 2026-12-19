import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { SupervisorSession } from '@shared/supervisor';

// TaskService's mutations on the real SQLite schema (in memory), so a test
// sees what the row keeps, not what a fake DatabaseService chose to.
let raw: Database.Database;
let db: ReturnType<typeof drizzle>;
vi.mock('@main/db/client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: () => db }));
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

const m = vi.hoisted(() => ({
  sessions: [] as Array<Partial<SupervisorSession>>,
  stopTaskSession: vi.fn(async (_id: string, _reason: string) => {}),
  killPtyAwait: vi.fn(async (_id: string) => {}),
  gitDirs: vi.fn((_dir: string): { gitDir: string; commonDir: string } | null => null),
  getBranch: vi.fn(async (_dir: string): Promise<string | null> => null),
  capture: vi.fn(),
  portsWatcher: { followTask: vi.fn(), unwatch: vi.fn() },
}));
vi.mock('@main/services/session', () => ({
  supervisorService: { refresh: async () => m.sessions },
  taskSessionService: { stop: m.stopTaskSession },
  ptyRegistry: { kill: m.killPtyAwait },
}));
vi.mock('@main/services/git', () => ({
  GitService: { getBranch: m.getBranch },
  gitDirs: m.gitDirs,
}));
vi.mock('@main/services/telemetry', () => ({ TelemetryService: { capture: m.capture } }));
vi.mock('@main/services/worktree', () => ({ worktreeService: {} }));
vi.mock('@main/services/forge', () => ({
  GithubService: { postBranchComment: async () => {} },
  AzureDevOpsService: {},
  ConnectionConfigService: { getAdoAccess: () => null },
}));
vi.mock('@main/services/ports', () => ({
  WorkspacePortsRuntime: {},
  portsConfigWatcher: m.portsWatcher,
}));
vi.mock('@main/services/projects', () => ({ loadWorkspaceConfig: () => null }));

import { DatabaseService, runMigrations } from '@main/db';
import { TaskService } from '../TaskService';
import { taskEvents, type TaskChangedEvent } from '../taskEvents';

const changed: string[] = [];
taskEvents.on('task-changed', (e: TaskChangedEvent) => changed.push(e.projectId));

const linkedItems = [{ provider: 'github' as const, id: 7, title: 'Login bug', url: 'u' }];

function seedTask(over: Partial<Parameters<typeof DatabaseService.saveTask>[0]> = {}) {
  return DatabaseService.saveTask({
    projectId: 'p1',
    name: 'fix-login',
    branch: 'fix-login',
    path: '/repo/wt',
    linkedItems,
    ...over,
  });
}

beforeEach(() => {
  raw = new Database(':memory:');
  db = drizzle(raw);
  runMigrations({ hasGit: () => false });
  raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'app', '/repo')`).run();
  changed.length = 0;
  m.sessions = [];
  vi.clearAllMocks();
  m.gitDirs.mockReturnValue(null);
  m.getBranch.mockResolvedValue(null);
});

describe('TaskService.update', () => {
  it('renames a task and keeps its linked items, branch and folder', () => {
    const task = seedTask();
    const saved = TaskService.update(task.id, { name: 'renamed' });
    expect(saved).toMatchObject({
      name: 'renamed',
      linkedItems,
      branch: 'fix-login',
      path: '/repo/wt',
    });
    expect(DatabaseService.getTask(task.id)).toMatchObject({ name: 'renamed', linkedItems });
    expect(changed).toEqual(['p1']);
  });

  it('keeps an item dashctl linked after the renderer loaded the task', () => {
    const task = seedTask({ linkedItems: null });
    TaskService.linkItems(task.id, linkedItems);
    TaskService.update(task.id, { model: 'opus', permissionMode: 'acceptEdits' });
    expect(DatabaseService.getTask(task.id)).toMatchObject({
      model: 'opus',
      permissionMode: 'acceptEdits',
      linkedItems,
    });
  });

  it('writes the flags and launch options a patch gives in one go', () => {
    const task = seedTask();
    TaskService.update(task.id, { protected: true, launchOptions: { effort: 'high' } });
    expect(DatabaseService.getTask(task.id)).toMatchObject({ protected: true, effort: 'high' });
  });

  it('refuses invalid launch options before writing anything beside them', () => {
    const task = seedTask();
    expect(() =>
      TaskService.update(task.id, { favorite: true, launchOptions: { addDirs: ['relative'] } }),
    ).toThrow(
      expect.objectContaining({ code: 'VALIDATION', message: expect.stringMatching(/^Folders:/) }),
    );
    expect(DatabaseService.getTask(task.id)?.favorite).toBe(false);
    expect(changed).toEqual([]);
  });

  it('refuses an empty patch and an unknown task, and emits nothing', () => {
    const task = seedTask();
    expect(() => TaskService.update(task.id, {})).toThrow(
      expect.objectContaining({ code: 'VALIDATION' }),
    );
    expect(() => TaskService.update('gone', { favorite: true })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(changed).toEqual([]);
  });
});

describe('TaskService.archiveProject and restoreProject', () => {
  it('puts the live sessions to sleep, archives the project, and restores it as it was', async () => {
    const live = seedTask({ name: 'live', path: '/repo/a' });
    DatabaseService.setTaskSession(live.id, { jobId: 'j1', sessionId: null });
    const asleep = seedTask({ name: 'asleep', path: '/repo/b' });
    const archived = seedTask({ name: 'archived', path: '/repo/c' });
    DatabaseService.setTaskSession(archived.id, { jobId: 'j2', sessionId: null });
    DatabaseService.archiveTask(archived.id);

    await TaskService.archiveProject('p1');
    expect(m.stopTaskSession.mock.calls).toEqual([[live.id, 'project_archived']]);
    expect(DatabaseService.getProjects()[0]?.archivedAt).toBeTruthy();

    // Its tasks' ports.json watches close with it, as at boot, and come back with it.
    const ids = [live.id, asleep.id, archived.id];
    expect(m.portsWatcher.unwatch.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
    TaskService.restoreProject('p1');
    expect(m.portsWatcher.followTask.mock.calls.map(([t]) => t.id).sort()).toEqual([...ids].sort());
    expect(DatabaseService.getProjects()[0]?.archivedAt).toBeNull();
    expect(DatabaseService.getTask(archived.id)?.archivedAt).toBeTruthy();
    expect(m.capture.mock.calls.map(([event]) => event)).toEqual([
      'project_archived',
      'project_restored',
    ]);
  });
});

describe('TaskService.adopt', () => {
  const session = { id: 'job-1', cwd: '/repo/wt', name: 'spike', sessionId: 's1' };

  it('makes the session a task at its cwd, on its branch, and announces it', async () => {
    m.sessions = [session];
    m.gitDirs.mockReturnValue({ gitDir: '/repo/.git/worktrees/wt', commonDir: '/repo/.git' });
    m.getBranch.mockResolvedValue('spike-branch');
    const task = await TaskService.adopt('p1', 'job-1');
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
    const task = await TaskService.adopt('p1', 'job-1');
    expect(task).toMatchObject({ name: 'session job-1', branch: '', useWorktree: false });
    expect(m.getBranch).not.toHaveBeenCalled();
  });

  it('refuses a session no longer listed, or one a task already owns', async () => {
    await expect(TaskService.adopt('p1', 'job-1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    m.sessions = [session];
    await TaskService.adopt('p1', 'job-1');
    await expect(TaskService.adopt('p1', 'job-1')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(DatabaseService.getTasks('p1')).toHaveLength(1);
  });
});
