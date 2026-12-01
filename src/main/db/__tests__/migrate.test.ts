import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;
vi.mock('../client', () => ({ getRawDb: () => db }));

import { runMigrations, USER_VERSION } from '../migrate';

beforeEach(() => {
  db = new Database(':memory:');
});

function insertTask(id: string, totalTokens: number) {
  db.prepare(
    `INSERT INTO tasks (id, project_id, name, branch, path, total_tokens, tokens_backfilled_at)
     VALUES (?, 'p1', ?, 'b', ?, ?, '2026-01-01T00:00:00Z')`,
  ).run(id, id, `/repo/.claude/worktrees/${id}`, totalTokens);
}

const backfilledAt = (id: string) =>
  (db.prepare(`SELECT tokens_backfilled_at AS t FROM tasks WHERE id = ?`).get(id) as { t: string })
    .t;

describe('runMigrations: user_version', () => {
  it('leaves a fresh database at USER_VERSION, which the shared-data guard measures against', () => {
    runMigrations({ hasGit: () => false });
    expect(db.pragma('user_version', { simple: true })).toBe(USER_VERSION);
  });
});

describe('runMigrations: token re-backfill after the path-encoding fix', () => {
  it('re-queues zero-token tasks once and leaves real totals alone', () => {
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    insertTask('empty', 0);
    insertTask('counted', 1234);
    db.pragma('user_version = 0'); // as an install from before 0.16.15

    runMigrations({ hasGit: () => false });
    expect(backfilledAt('empty')).toBeNull();
    expect(backfilledAt('counted')).not.toBeNull();

    db.prepare(`UPDATE tasks SET tokens_backfilled_at = 'later' WHERE id = 'empty'`).run();
    runMigrations({ hasGit: () => false });
    expect(backfilledAt('empty')).toBe('later');
  });
});

describe('runMigrations: Dash access and parent task columns', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(tasks)`).all() as Col[]).find((c) => c.name === name);

  it('adds dash_access (NOT NULL DEFAULT 0) and parent_task_id, idempotently', () => {
    runMigrations({ hasGit: () => false });
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();

    expect(column('dash_access')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    expect(column('parent_task_id')).toMatchObject({ type: 'TEXT', notnull: 0 });
  });
});

describe('runMigrations: favourite tasks', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(tasks)`).all() as Col[]).find((c) => c.name === name);

  it('adds favorite (NOT NULL DEFAULT 0) to existing rows, idempotently, keeping the rest', () => {
    // An install from before the column, with a task in it.
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 'old', 'b', '/w')`,
    ).run();
    db.exec(`ALTER TABLE tasks DROP COLUMN favorite`);

    runMigrations({ hasGit: () => false });
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();

    expect(column('favorite')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    expect(db.prepare(`SELECT name, favorite FROM tasks WHERE id = 't1'`).get()).toEqual({
      name: 'old',
      favorite: 0,
    });
  });
});

describe('runMigrations: PR review draft columns on diff comments', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(diff_editor_comments)`).all() as Col[]).find(
      (c) => c.name === name,
    );

  it('adds side, reply_to and author, idempotently', () => {
    runMigrations({ hasGit: () => false });
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();
    expect(column('side')).toMatchObject({ type: 'TEXT', notnull: 1, dflt_value: "'RIGHT'" });
    expect(column('reply_to')).toMatchObject({ type: 'TEXT', notnull: 0 });
    expect(column('author')).toMatchObject({ type: 'TEXT', notnull: 1, dflt_value: "'user'" });
  });
});

describe('runMigrations: memory_seen_at on projects', () => {
  const seenAt = (id: string) =>
    (
      db.prepare(`SELECT memory_seen_at AS t FROM projects WHERE id = ?`).get(id) as {
        t: number | null;
      }
    ).t;

  it('adds the column, marks existing projects seen now, and leaves it alone on later runs', () => {
    runMigrations({ hasGit: () => false });
    db.exec(`ALTER TABLE projects DROP COLUMN memory_seen_at`); // as a DB from before the badge
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();

    const before = Date.now();
    runMigrations({ hasGit: () => false });
    expect(seenAt('p1')).toBeGreaterThanOrEqual(before);

    db.prepare(`UPDATE projects SET memory_seen_at = 5 WHERE id = 'p1'`).run();
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();
    expect(seenAt('p1')).toBe(5);
  });
});

describe('runMigrations: worktree script columns', () => {
  const columns = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

  it('drops them from a DB that has them, keeps the rows, and runs again cleanly', () => {
    runMigrations({ hasGit: () => false });
    // As a DB from before the scripts went.
    db.exec(`ALTER TABLE projects ADD COLUMN worktree_setup_script TEXT`);
    db.exec(`ALTER TABLE tasks ADD COLUMN setup_script TEXT`);
    db.exec(`ALTER TABLE tasks ADD COLUMN teardown_script TEXT`);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    insertTask('t1', 0);
    db.prepare(`UPDATE tasks SET setup_script = 'pnpm install' WHERE id = 't1'`).run();

    runMigrations({ hasGit: () => false });
    expect(columns('projects')).not.toContain('worktree_setup_script');
    expect(columns('tasks')).not.toContain('setup_script');
    expect(columns('tasks')).not.toContain('teardown_script');
    expect(db.prepare(`SELECT id FROM tasks`).all()).toEqual([{ id: 't1' }]);

    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();
  });
});

describe('runMigrations: is_git_repo follows the disk at each start', () => {
  const isGit = (id: string) =>
    (db.prepare(`SELECT is_git_repo AS g FROM projects WHERE id = ?`).get(id) as { g: number }).g;

  beforeEach(() => {
    runMigrations({ hasGit: () => false });
    db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo) VALUES ('a', 'a', '/a', 0)`,
    ).run();
    db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo) VALUES ('b', 'b', '/b', 1)`,
    ).run();
  });

  it('sets each project from hasGit', () => {
    runMigrations({ hasGit: (dir) => dir === '/a' });
    expect([isGit('a'), isGit('b')]).toEqual([1, 0]);
  });

  it('follows the disk again on the next start', () => {
    runMigrations({ hasGit: (dir) => dir === '/a' });
    runMigrations({ hasGit: () => true });
    expect([isGit('a'), isGit('b')]).toEqual([1, 1]);
  });
});

describe('runMigrations: a diff comment’s revision', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = () =>
    (db.prepare(`PRAGMA table_info(diff_editor_comments)`).all() as Col[]).find(
      (c) => c.name === 'revision',
    );

  it('adds the column to a database from before it, with every row there is at 1, and leaves the count alone when run again', () => {
    runMigrations({ hasGit: () => false });
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 't', 'b', '/repo')`,
    ).run();
    // As an install from before the column.
    db.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    expect(column()).toBeUndefined();
    const insert = db.prepare(
      `INSERT INTO diff_editor_comments (id, task_id, file_path, start_line, end_line, text, updated_at)
       VALUES (?, 't1', 'a.ts', 1, 1, 'x', '2026-01-01T00:00:00.000Z')`,
    );
    insert.run('old1');
    insert.run('old2');

    runMigrations({ hasGit: () => false });
    expect(column()).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '1' });
    const revisions = () =>
      db.prepare(`SELECT id, revision, updated_at FROM diff_editor_comments ORDER BY id`).all();
    expect(revisions()).toEqual([
      { id: 'old1', revision: 1, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 'old2', revision: 1, updated_at: '2026-01-01T00:00:00.000Z' },
    ]);

    db.exec(`UPDATE diff_editor_comments SET revision = 7 WHERE id = 'old1'`);
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();
    expect(revisions()).toMatchObject([{ revision: 7 }, { revision: 1 }]);
  });

  it('adds the column only where it is missing: another error stops the start', () => {
    runMigrations({ hasGit: () => false });
    db.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const exec = db.exec.bind(db);
    vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql.includes('ADD COLUMN revision')) throw new Error('disk I/O error');
      return exec(sql);
    });
    expect(() => runMigrations({ hasGit: () => false })).toThrow('disk I/O error');
  });
});

describe('runMigrations: dead data', () => {
  const columns = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const tables = () =>
    (
      db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]
    ).map((t) => t.name);
  const DEAD_COLUMNS = ['linked_issues', 'auto_approve', 'last_session_id'];
  const DEAD_TABLES = ['conversations', 'pr_reviews_in_progress'];

  /** A database as a build from before linked_items and permission_mode left it, with a task. */
  function legacyDatabase() {
    runMigrations({ hasGit: () => false });
    db.exec(`
      ALTER TABLE tasks DROP COLUMN linked_items;
      ALTER TABLE tasks DROP COLUMN permission_mode;
      ALTER TABLE tasks ADD COLUMN auto_approve INTEGER DEFAULT 0;
      ALTER TABLE tasks ADD COLUMN linked_issues TEXT;
      ALTER TABLE tasks ADD COLUMN last_session_id TEXT;
      CREATE TABLE conversations (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        title TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0, is_main INTEGER NOT NULL DEFAULT 0,
        display_order INTEGER NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT
      );
      CREATE INDEX idx_conversations_task_id ON conversations(task_id);
      CREATE TABLE pr_reviews_in_progress (
        task_id TEXT NOT NULL, provider TEXT NOT NULL, number INTEGER NOT NULL,
        PRIMARY KEY (task_id, provider, number)
      );
    `);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, status, auto_approve, linked_issues, last_session_id)
       VALUES ('yolo', 'p1', 'y', 'b', '/w1', 'active', 1, '[7, 9]', 'old-session'),
              ('careful', 'p1', 'c', 'b', '/w2', 'idle', 0, NULL, NULL)`,
    ).run();
    db.prepare(
      `INSERT INTO conversations (id, task_id, title) VALUES ('c1', 'yolo', 'Main')`,
    ).run();
  }

  it('creates none of it on a fresh database, which keeps tasks.status for older builds', () => {
    runMigrations({ hasGit: () => false });
    for (const col of DEAD_COLUMNS) expect(columns('tasks')).not.toContain(col);
    expect(columns('tasks')).toContain('status');
    for (const table of DEAD_TABLES) expect(tables()).not.toContain(table);
  });

  it('carries links and auto-approve over, then drops it from an older database, keeping the tasks', () => {
    legacyDatabase();
    runMigrations({ hasGit: () => false });

    for (const col of DEAD_COLUMNS) expect(columns('tasks')).not.toContain(col);
    for (const table of DEAD_TABLES) expect(tables()).not.toContain(table);
    expect(
      db.prepare(`SELECT id, permission_mode, linked_items FROM tasks ORDER BY id`).all(),
    ).toEqual([
      { id: 'careful', permission_mode: 'default', linked_items: null },
      {
        id: 'yolo',
        permission_mode: 'bypassPermissions',
        linked_items: JSON.stringify([
          { provider: 'github', id: 7, title: '', url: '' },
          { provider: 'github', id: 9, title: '', url: '' },
        ]),
      },
    ]);
    expect(() => runMigrations({ hasGit: () => false })).not.toThrow();
  });

  it('drops linked_issues where an empty list is all a task left unconverted', () => {
    legacyDatabase();
    db.prepare(`UPDATE tasks SET linked_issues = '[]' WHERE id = 'careful'`).run();
    runMigrations({ hasGit: () => false });
    expect(columns('tasks')).not.toContain('linked_issues');
  });

  it('keeps linked_issues, and names the tasks, while a link did not carry over', () => {
    legacyDatabase();
    db.prepare(`UPDATE tasks SET linked_issues = 'not json' WHERE id = 'careful'`).run();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    runMigrations({ hasGit: () => false });
    expect(columns('tasks')).toContain('linked_issues');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('careful'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('yolo'));
    expect(db.prepare(`SELECT linked_issues FROM tasks WHERE id = 'careful'`).get()).toEqual({
      linked_issues: 'not json',
    });
    for (const col of ['auto_approve', 'last_session_id']) {
      expect(columns('tasks')).not.toContain(col);
    }
    warn.mockRestore();
  });

  it('drops what an older build re-added to a migrated database, leaving its rows', () => {
    runMigrations({ hasGit: () => false });
    // An older build's own steps on its next start, then its INSERT, which names status.
    db.exec(`
      ALTER TABLE tasks ADD COLUMN auto_approve INTEGER DEFAULT 0;
      ALTER TABLE tasks ADD COLUMN linked_issues TEXT;
      ALTER TABLE tasks ADD COLUMN last_session_id TEXT;
      CREATE TABLE conversations (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, title TEXT NOT NULL);
    `);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, status, auto_approve, last_session_id)
       VALUES ('t1', 'p1', 't', 'b', '/w', 'idle', 0, NULL)`,
    ).run();

    runMigrations({ hasGit: () => false });
    for (const col of DEAD_COLUMNS) expect(columns('tasks')).not.toContain(col);
    expect(tables()).not.toContain('conversations');
    expect(db.prepare(`SELECT id, permission_mode FROM tasks`).all()).toEqual([
      { id: 't1', permission_mode: 'default' },
    ]);
  });
});

describe('runMigrations: sort_order', () => {
  const order = () =>
    db.prepare(`SELECT id, sort_order AS n FROM tasks ORDER BY id`).all() as {
      id: string;
      n: number;
    }[];

  it("numbers each project's tasks newest first when the column arrives, and not again", () => {
    runMigrations({ hasGit: () => false });
    db.exec(`ALTER TABLE tasks DROP COLUMN sort_order`); // as a DB from before the column
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    const insert = db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, created_at) VALUES (?, 'p1', ?, 'b', ?, ?)`,
    );
    insert.run('old', 'old', '/w1', '2026-01-01');
    insert.run('new', 'new', '/w2', '2026-02-01');

    runMigrations({ hasGit: () => false });
    expect(order()).toEqual([
      { id: 'new', n: 0 },
      { id: 'old', n: 1 },
    ]);

    // A start with every task at 0 (as two moved to the top) leaves the order alone.
    db.exec(`UPDATE tasks SET sort_order = 0`);
    runMigrations({ hasGit: () => false });
    expect(order()).toEqual([
      { id: 'new', n: 0 },
      { id: 'old', n: 0 },
    ]);
  });
});
