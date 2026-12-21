import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;
vi.mock('@main/db/client', () => ({ getRawDb: () => db }));

import { runMigrations } from '@main/db';
import { createTaskPrsRepo, type PrSnapshot } from '../taskPrsRepo';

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

  const snap = (title: string, state: PrSnapshot['state'] = 'open'): PrSnapshot => ({
    title,
    url: `https://github.com/o/r/pull/${title}`,
    state,
  });

  it('lists a task’s links newest first, each once, with their snapshots', () => {
    const repo = createTaskPrsRepo(db);
    expect(repo.add('t1', { provider: 'github', number: 4 }, null)).toBe(true);
    expect(repo.add('t1', { provider: 'github', number: 9 }, snap('9'))).toBe(true);
    expect(repo.add('t1', { provider: 'github', number: 4 }, snap('4'))).toBe(false);
    repo.add('t2', { provider: 'ado', number: 7 }, null);
    expect(repo.list('t1')).toEqual([
      { provider: 'github', number: 9, snapshot: snap('9') },
      // Linked again with a snapshot: it keeps its place and takes the snapshot.
      { provider: 'github', number: 4, snapshot: snap('4') },
    ]);
    expect(repo.list('t2')).toEqual([{ provider: 'ado', number: 7, snapshot: null }]);
  });

  it("updates the snapshots of the task's links only", () => {
    const repo = createTaskPrsRepo(db);
    repo.add('t1', { provider: 'github', number: 4 }, null);
    repo.update('t1', [
      { provider: 'github', number: 4, ...snap('4', 'merged') },
      { provider: 'github', number: 5, ...snap('5') },
    ]);
    expect(repo.list('t1')).toEqual([
      { provider: 'github', number: 4, snapshot: snap('4', 'merged') },
    ]);
  });

  it('fails loudly on a provider or state Dash never writes', () => {
    const repo = createTaskPrsRepo(db);
    db.prepare(`INSERT INTO task_prs (task_id, provider, number) VALUES ('t1', 'gitlab', 3)`).run();
    expect(() => repo.list('t1')).toThrow("unknown provider 'gitlab'");
    db.prepare(`DELETE FROM task_prs`).run();
    db.prepare(
      `INSERT INTO task_prs (task_id, provider, number, state) VALUES ('t1', 'github', 3, 'draft')`,
    ).run();
    expect(() => repo.list('t1')).toThrow("unknown state 'draft'");
  });

  it('removes a link, and says when there was none', () => {
    const repo = createTaskPrsRepo(db);
    repo.add('t1', { provider: 'github', number: 4 }, null);
    expect(repo.remove('t1', { provider: 'ado', number: 4 })).toBe(false);
    expect(repo.remove('t1', { provider: 'github', number: 4 })).toBe(true);
    expect(repo.list('t1')).toEqual([]);
  });

  it('goes with its task', () => {
    const repo = createTaskPrsRepo(db);
    repo.add('t1', { provider: 'github', number: 4 }, null);
    db.prepare(`DELETE FROM tasks WHERE id = 't1'`).run();
    expect(repo.list('t1')).toEqual([]);
  });
});
