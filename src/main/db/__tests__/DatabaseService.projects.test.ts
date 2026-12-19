import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../schema';

let raw: Database.Database;
let db: ReturnType<typeof drizzle<typeof schema>>;
const opened = vi.hoisted(() => vi.fn(() => db));
vi.mock('../client', () => ({ getDb: () => db, getRawDb: () => raw, initDb: opened }));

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
import { runMigrations } from '../migrate';
import { DatabaseService } from '../DatabaseService';

beforeEach(() => {
  raw = new Database(':memory:');
  db = drizzle(raw, { schema });
  // The first opens with the watches; later ones keep them (initialize runs once).
  DatabaseService.initialize({
    hasGit: () => false,
    watches: { syncMemoryWatches: memory, syncGitPresenceWatches: presence },
  });
  runMigrations({ hasGit: () => false });
  calls.length = 0;
  memory.mockClear();
  presence.mockClear();
});

describe('DatabaseService keeps the project watches in step with the projects', () => {
  it('saving a project starts its memory watch', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(calls).toEqual(['memory:p1', 'presence:p1']);
  });

  it('moving a project resyncs both watches with its new path', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/moved' });
    expect(memory.mock.lastCall?.[0]).toMatchObject([{ id: 'p1', path: '/moved' }]);
    expect(presence.mock.lastCall?.[0]).toMatchObject([{ id: 'p1', path: '/moved' }]);
    expect(calls).toEqual(['memory:p1', 'presence:p1']);
  });

  it('deleting a project stops its memory watch and git-presence watch', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    DatabaseService.saveProject({ id: 'p2', name: 'q', path: '/other' });
    calls.length = 0;
    DatabaseService.deleteProject('p1');
    expect(calls).toEqual(['memory:p2', 'presence:p2']);
  });

  it('archiving or restoring a project resyncs only the git-presence watch', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    DatabaseService.setProjectArchived('p1', true);
    DatabaseService.setProjectArchived('p1', false);
    expect(calls).toEqual(['presence:p1', 'presence:p1']);
    expect(presence.mock.calls.at(-2)![0]).toMatchObject([
      { id: 'p1', archivedAt: expect.any(String) },
    ]);
    expect(presence.mock.calls.at(-1)![0]).toMatchObject([{ id: 'p1', archivedAt: null }]);
  });

  it('reading and writing tasks touches neither watch', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    calls.length = 0;
    const t = DatabaseService.saveTask({
      projectId: 'p1',
      branch: 'b',
      path: '/repo/wt',
      name: 'a',
    });
    DatabaseService.archiveTask(t.id);
    DatabaseService.deleteTask(t.id);
    expect(calls).toEqual([]);
  });
});

describe('before initialize wires the watches', () => {
  it('the default port does nothing, as the real watches do before they start, and says so once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    const { UNWIRED_PROJECT_WATCHES } = await import('../projectWatches');
    UNWIRED_PROJECT_WATCHES.syncMemoryWatches([]);
    UNWIRED_PROJECT_WATCHES.syncGitPresenceWatches([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('projectWatches is not wired'));
    error.mockRestore();
  });
});

describe('DatabaseService projects: what Dash remembers of one', () => {
  it('keeps a dismissed feature per project, once', () => {
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    DatabaseService.saveProject({ id: 'p2', name: 'q', path: '/other' });
    expect(DatabaseService.isFeatureDismissed('p1', 'ports')).toBe(false);
    DatabaseService.markFeatureDismissed('p1', 'ports');
    DatabaseService.markFeatureDismissed('p1', 'ports');
    expect(DatabaseService.isFeatureDismissed('p1', 'ports')).toBe(true);
    expect(DatabaseService.isFeatureDismissed('p1', 'other')).toBe(false);
    expect(DatabaseService.isFeatureDismissed('p2', 'ports')).toBe(false);
  });

  it("counts a new project's memories as seen, and keeps the time it is told", () => {
    const before = Date.now();
    DatabaseService.saveProject({ id: 'p1', name: 'p', path: '/repo' });
    expect(DatabaseService.getMemorySeenAt('p1')).toBeGreaterThanOrEqual(before);
    DatabaseService.setMemorySeenAt('p1', 42);
    expect(DatabaseService.getMemorySeenAt('p1')).toBe(42);
    expect(DatabaseService.getMemorySeenAt('nope')).toBeNull();
  });
});

describe('DatabaseService.initialize', () => {
  it('runs once: a second call opens nothing, migrates nothing and keeps the first watches', () => {
    const hasGit = vi.fn(() => false);
    const other = { syncMemoryWatches: vi.fn(), syncGitPresenceWatches: vi.fn() };
    raw.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    DatabaseService.initialize({ hasGit, watches: other });
    expect(opened).toHaveBeenCalledTimes(1);
    expect(hasGit).not.toHaveBeenCalled();
    DatabaseService.saveProject({ id: 'p2', name: 'q', path: '/other' });
    expect(other.syncMemoryWatches).not.toHaveBeenCalled();
    expect(memory).toHaveBeenCalledTimes(1);
  });
});
