import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;
vi.mock('@main/db/client', () => ({ getRawDb: () => db }));

import { runMigrations } from '@main/db';
import { createTaskPrsRepo } from '../taskPrsRepo';

describe('taskPrsRepo', () => {
  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    for (const id of ['t1', 't2'])
      db.prepare(
        `INSERT INTO tasks (id, project_id, name, branch, path) VALUES (?, 'p1', 't', 'b', '/repo')`,
      ).run(id);
  });

  it('lists a task’s links newest first, each once', () => {
    const repo = createTaskPrsRepo(db);
    expect(repo.add('t1', { provider: 'github', number: 4 }, 'session')).toBe(true);
    expect(repo.add('t1', { provider: 'github', number: 9 }, 'manual')).toBe(true);
    expect(repo.add('t1', { provider: 'github', number: 4 }, 'manual')).toBe(false);
    repo.add('t2', { provider: 'ado', number: 7 }, 'session');
    expect(repo.list('t1')).toEqual([
      { provider: 'github', number: 9 },
      { provider: 'github', number: 4 },
    ]);
    expect(repo.list('t2')).toEqual([{ provider: 'ado', number: 7 }]);
  });

  it('removes a link, and says when there was none', () => {
    const repo = createTaskPrsRepo(db);
    repo.add('t1', { provider: 'github', number: 4 }, 'session');
    expect(repo.remove('t1', { provider: 'ado', number: 4 })).toBe(false);
    expect(repo.remove('t1', { provider: 'github', number: 4 })).toBe(true);
    expect(repo.list('t1')).toEqual([]);
  });

  it('goes with its task', () => {
    const repo = createTaskPrsRepo(db);
    repo.add('t1', { provider: 'github', number: 4 }, 'session');
    db.prepare(`DELETE FROM tasks WHERE id = 't1'`).run();
    expect(repo.list('t1')).toEqual([]);
  });
});
