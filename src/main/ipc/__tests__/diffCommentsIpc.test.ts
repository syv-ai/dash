import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;
vi.mock('@main/db/client', () => ({ getRawDb: () => db }));
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));

import { runMigrations } from '@main/db';
import { createDiffCommentsRepo, type DiffCommentsRepo } from '@main/services/comments';
import { moveEach } from '../diffCommentsIpc';

describe('diffComments:move', () => {
  let repo: DiffCommentsRepo;
  const lines = (startLine: number, endLine = startLine) => ({ startLine, endLine });
  const live = (id: string, startLine: number, taskId = 't1') =>
    repo.upsertFromUser({
      id,
      taskId,
      filePath: 'src/a.ts',
      ...lines(startLine),
      text: 'hm',
      sent: false,
      viewScope: 'live',
    });
  const stored = () => repo.listByTask('t1').map((c) => [c.id, c.startLine, c.endLine]);

  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    for (const id of ['t1', 't2']) {
      db.prepare(
        `INSERT INTO tasks (id, project_id, name, branch, path) VALUES (?, 'p1', ?, 'b', '/repo')`,
      ).run(id, id);
    }
    repo = createDiffCommentsRepo(db);
  });

  it('skips a move that is not one on its own: the rest are made, and its row is answered where it is', () => {
    live('a', 3);
    live('b', 8);
    live('c', 12);
    live('d', 20);
    const answered = moveEach(repo, 't1', [
      { id: 'a', from: lines(3), to: lines(0) },
      { id: 'b', from: lines(8), to: lines(9) },
      { id: 'c', from: lines(12), to: lines(15, 13) },
      { id: 'd', from: lines(20), to: null },
      { id: 'gone', from: lines(1), to: lines(1.5) },
    ]);
    expect(stored()).toEqual([
      ['a', 3, 3],
      ['b', 9, 9],
      ['c', 12, 12],
    ]);
    expect(answered.map((c) => [c.id, c.startLine]).sort()).toEqual([
      ['a', 3],
      ['b', 9],
      ['c', 12],
    ]);
  });

  it("never answers another task's row for a skipped move", () => {
    live('theirs', 3, 't2');
    expect(moveEach(repo, 't1', [{ id: 'theirs', from: lines(3), to: lines(0) }])).toEqual([]);
  });
});
