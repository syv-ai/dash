import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';

let raw: Database.Database;
const opened = vi.fn(() => raw);

const { calls, memory, presence } = vi.hoisted(() => {
  const calls: string[] = [];
  const ids = (projects: { id: string }[]) => projects.map((p) => p.id).join(',');
  return {
    calls,
    memory: vi.fn((projects: { id: string }[]) => {
      calls.push(`memory:${ids(projects)}`);
    }),
    presence: vi.fn((projects: { id: string }[]) => {
      calls.push(`presence:${ids(projects)}`);
    }),
  };
});
import { DatabaseService } from '../DatabaseService';

let database: DatabaseService;

beforeEach(() => {
  raw = new Database(':memory:');
  opened.mockClear();
  database = new DatabaseService({ open: opened });
  database.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: memory, syncGitPresenceWatches: presence },
  });
  calls.length = 0;
  memory.mockClear();
  presence.mockClear();
});

describe('DatabaseService keeps the project watches in step with the projects', () => {
  it('saving a project starts its memory watch', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(calls).toEqual(['memory:p1', 'presence:p1']);
  });

  it('moving a project resyncs both watches with its new path', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    database.saveProject({ id: 'p1', name: 'p', path: '/moved' });
    expect(memory.mock.lastCall?.[0]).toMatchObject([{ id: 'p1', path: '/moved' }]);
    expect(presence.mock.lastCall?.[0]).toMatchObject([{ id: 'p1', path: '/moved' }]);
    expect(calls).toEqual(['memory:p1', 'presence:p1']);
  });

  it('deleting a project stops its memory watch and git-presence watch', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    database.saveProject({ id: 'p2', name: 'q', path: '/other' });
    calls.length = 0;
    database.deleteProject('p1');
    expect(calls).toEqual(['memory:p2', 'presence:p2']);
  });

  it('archiving or restoring a project resyncs only the git-presence watch', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    database.setProjectArchived('p1', true);
    database.setProjectArchived('p1', false);
    expect(calls).toEqual(['presence:p1', 'presence:p1']);
    expect(presence.mock.calls.at(-2)![0]).toMatchObject([
      { id: 'p1', archivedAt: expect.any(String) },
    ]);
    expect(presence.mock.calls.at(-1)![0]).toMatchObject([{ id: 'p1', archivedAt: null }]);
  });

  it('reading and writing tasks touches neither watch', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    const t = database.saveTask({
      projectId: 'p1',
      branch: 'b',
      path: '/repo/wt',
      name: 'a',
    });
    database.archiveTask(t.id);
    database.deleteTask(t.id);
    expect(calls).toEqual([]);
  });
});

describe('before initialize', () => {
  it('a read throws that the database is not initialized', () => {
    const unopened = new DatabaseService({ open: opened });
    expect(() => unopened.getAllProjects()).toThrow('Database not initialized');
  });
});

describe('DatabaseService projects: what Dash remembers of one', () => {
  it('keeps a dismissed feature per project, once', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    database.saveProject({ id: 'p2', name: 'q', path: '/other' });
    expect(database.isFeatureDismissed('p1', 'ports')).toBe(false);
    database.markFeatureDismissed('p1', 'ports');
    database.markFeatureDismissed('p1', 'ports');
    expect(database.isFeatureDismissed('p1', 'ports')).toBe(true);
    expect(database.isFeatureDismissed('p1', 'other')).toBe(false);
    expect(database.isFeatureDismissed('p2', 'ports')).toBe(false);
  });

  it("counts a new project's memories as seen, and keeps the time it is told", () => {
    const before = Date.now();
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(database.getMemorySeenAt('p1')).toBeGreaterThanOrEqual(before);
    database.setMemorySeenAt('p1', 42);
    expect(database.getMemorySeenAt('p1')).toBe(42);
    expect(database.getMemorySeenAt('nope')).toBeNull();
  });
});

describe('DatabaseService.saveProject: an update sets only the fields it is given', () => {
  const git = {
    isGitRepo: true,
    gitRemote: 'git@host:org/repo.git',
    gitBranch: 'main',
    baseRef: 'origin/main',
  };

  it('adds a project as a git repository with no remote, branch or base ref when none is given', () => {
    expect(database.saveProject({ id: 'p1', name: 'p', path: '/repo' })).toMatchObject({
      isGitRepo: true,
      gitRemote: null,
      gitBranch: null,
      baseRef: null,
    });
  });

  it('keeps the git fields an update leaves out', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo', ...git });
    database.saveProject({ id: 'p2', name: 'f', path: '/folder', isGitRepo: false });
    database.saveProject({ id: 'p1', name: 'renamed', path: '/repo' });
    database.saveProject({ id: 'p2', name: 'folder', path: '/folder' });
    expect(database.getListedProjects()).toMatchObject([
      { id: 'p1', name: 'renamed', ...git },
      { id: 'p2', name: 'folder', isGitRepo: false },
    ]);
  });

  it('keeps the name and path an update leaves out, so recording git facts never undoes a rename', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo', isGitRepo: false });
    database.saveProject({ id: 'p1', name: 'renamed' });
    database.saveProject({ id: 'p1', ...git });
    expect(database.getProject('p1')).toMatchObject({ name: 'renamed', path: '/repo', ...git });
  });

  it('refuses an update by an id with no project, which has no name or path to add it by', () => {
    expect(() => database.saveProject({ id: 'gone', name: 'renamed' })).toThrow(/No project gone/);
    expect(database.getProject('gone')).toBeUndefined();
  });

  it('clears a field an update gives as null', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/repo', ...git });
    database.saveProject({ id: 'p1', name: 'p', path: '/repo', gitRemote: null });
    expect(database.getListedProjects()[0]).toMatchObject({ ...git, gitRemote: null });
  });
});

describe('DatabaseService.initialize', () => {
  it('runs once: a second call opens nothing, migrates nothing and keeps the first watches', () => {
    const hasGit = vi.fn(() => false);
    const other = { syncMemoryWatches: vi.fn(), syncGitPresenceWatches: vi.fn() };
    raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    database.initialize({ hasGit, watches: other });
    expect(opened).toHaveBeenCalledTimes(1);
    expect(hasGit).not.toHaveBeenCalled();
    database.saveProject({ id: 'p2', name: 'q', path: '/other' });
    expect(other.syncMemoryWatches).not.toHaveBeenCalled();
    expect(memory).toHaveBeenCalledTimes(1);
  });

  /** A service whose every open is a new in-memory database. */
  function ownService() {
    const open = vi.fn(() => new Database(':memory:'));
    const service = new DatabaseService({ open });
    const start = () =>
      service.initialize({
        hasGit: () => false,
        watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
      });
    start();
    return { service, open, start, connection: () => open.mock.results.at(-1)!.value };
  }

  it('opens and migrates each service its own database', () => {
    const a = ownService();
    const b = ownService();
    a.service.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(a.service.getAllProjects().map((p) => p.id)).toEqual(['p1']);
    expect(b.service.getAllProjects()).toEqual([]);
    expect(a.open).toHaveBeenCalledTimes(1);
    expect(b.open).toHaveBeenCalledTimes(1);
  });

  it("close closes that service's connection only, and initialize then opens a fresh one", () => {
    const a = ownService();
    const b = ownService();
    a.service.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    const first = a.connection();
    a.service.close();
    expect(first.open).toBe(false);
    expect(() => a.service.getAllProjects()).toThrow('Database not initialized');
    expect(b.service.getAllProjects()).toEqual([]);
    a.start();
    expect(a.open).toHaveBeenCalledTimes(2);
    expect(a.service.getAllProjects()).toEqual([]);
  });
});

describe("DatabaseService and the orchestrator's built-in project", () => {
  const builtIn = { id: ORCHESTRATOR_PROJECT_ID, name: 'Orchestrator', path: '/data/orchestrator' };

  it('lists and git-watches only the projects the person added, yet reads it by id or path', () => {
    database.saveProject({ ...builtIn, isGitRepo: false });
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(database.getListedProjects().map((p) => p.id)).toEqual(['p1']);
    expect(
      calls.filter((c) => c.startsWith('presence:') && c.includes(ORCHESTRATOR_PROJECT_ID)),
    ).toEqual([]);
    expect(database.getProject(ORCHESTRATOR_PROJECT_ID)).toMatchObject(builtIn);
    expect(database.getProjectAt('/data/orchestrator')?.id).toBe(ORCHESTRATOR_PROJECT_ID);
    expect(database.getProjectAt('/data')).toBeUndefined();
  });

  it('watches its memory folder beside the listed projects, so its Memories pane hears of a change', () => {
    database.saveProject({ ...builtIn, isGitRepo: false });
    database.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(calls).toContain(`memory:${ORCHESTRATOR_PROJECT_ID},p1`);
    expect(database.getAllProjects().map((p) => p.id)).toEqual([ORCHESTRATOR_PROJECT_ID, 'p1']);
  });

  it('refuses a project in its folder or inside it, but lets it be saved again', () => {
    database.saveProject({ ...builtIn, isGitRepo: false });
    for (const path of ['/data/orchestrator', '/data/orchestrator/notes']) {
      expect(() => database.saveProject({ name: 'x', path })).toThrow("Dash's own folder");
    }
    expect(database.getListedProjects()).toEqual([]);
    database.saveProject({ ...builtIn, path: '/moved/orchestrator', isGitRepo: false });
    expect(database.getProject(ORCHESTRATOR_PROJECT_ID)?.path).toBe('/moved/orchestrator');
  });
});

describe('DatabaseService.moveTaskFolder', () => {
  it('points the task at the new folder and keeps the old one as its previous path', () => {
    database.saveProject({ id: 'p1', name: 'p', path: '/old' });
    const task = database.saveTask({ projectId: 'p1', name: 't', branch: '', path: '/old' });
    database.moveTaskFolder(task.id, '/new');
    expect(database.getTask(task.id)).toMatchObject({ path: '/new', previousPath: '/old' });
    database.moveTaskFolder(task.id, '/new');
    expect(database.getTask(task.id)?.previousPath).toBe('/old');
  });
});
