import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';

let db: Database.Database;

import { runMigrations, USER_VERSION } from '../migrate';
import { ORCHESTRATOR_PROJECT_ID } from '@shared/orchestrator';

beforeEach(() => {
  db = new Database(':memory:');
});

describe('runMigrations: user_version', () => {
  it('leaves a fresh database at USER_VERSION, which the shared-data guard measures against', () => {
    runMigrations({ hasGit: () => false }, db);
    expect(db.pragma('user_version', { simple: true })).toBe(USER_VERSION);
  });
});

describe('runMigrations: git presence', () => {
  it("re-reads each project's git at start, but never the orchestrator's folder", () => {
    runMigrations({ hasGit: () => false }, db);
    const add = db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo) VALUES (?, ?, ?, 0)`,
    );
    add.run('p1', 'p', '/data/repo');
    add.run(ORCHESTRATOR_PROJECT_ID, 'Orchestrator', '/data/orchestrator');
    // A data folder inside a repository: every folder in it has git.
    runMigrations({ hasGit: () => true }, db);
    expect(db.prepare(`SELECT id, is_git_repo FROM projects ORDER BY id`).all()).toEqual([
      { id: ORCHESTRATOR_PROJECT_ID, is_git_repo: 0 },
      { id: 'p1', is_git_repo: 1 },
    ]);
  });
});

describe('runMigrations: Dash access and parent task columns', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(tasks)`).all() as Col[]).find((c) => c.name === name);

  it('adds dash_access (NOT NULL DEFAULT 0) and parent_task_id, idempotently', () => {
    runMigrations({ hasGit: () => false }, db);
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();

    expect(column('dash_access')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    expect(column('parent_task_id')).toMatchObject({ type: 'TEXT', notnull: 0 });
  });
});

describe('runMigrations: which task created a task', () => {
  it('takes it once from parent_task_id, which held it until then and stays what the task is under', () => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    const add = db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, parent_task_id) VALUES (?, 'p1', ?, 'b', '/w', ?)`,
    );
    add.run('main', 'main', null);
    add.run('t1', 't1', 'main');
    db.exec(`ALTER TABLE tasks DROP COLUMN created_by_task_id`);
    const rows = () =>
      db.prepare(`SELECT id, parent_task_id, created_by_task_id FROM tasks ORDER BY id`).all();

    runMigrations({ hasGit: () => false }, db);
    const moved = [
      { id: 'main', parent_task_id: null, created_by_task_id: null },
      { id: 't1', parent_task_id: 'main', created_by_task_id: 'main' },
    ];
    expect(rows()).toEqual(moved);

    // The person moves it out: the next start leaves both as they are.
    db.exec(`UPDATE tasks SET parent_task_id = NULL`);
    runMigrations({ hasGit: () => false }, db);
    expect(rows()).toEqual([moved[0], { ...moved[1], parent_task_id: null }]);
  });
});

describe('runMigrations: favourite tasks', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(tasks)`).all() as Col[]).find((c) => c.name === name);

  it('adds favorite (NOT NULL DEFAULT 0) to existing rows, idempotently, keeping the rest', () => {
    // An install from before the column, with a task in it.
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 'old', 'b', '/w')`,
    ).run();
    db.exec(`ALTER TABLE tasks DROP COLUMN favorite`);

    runMigrations({ hasGit: () => false }, db);
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();

    expect(column('favorite')).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
    expect(db.prepare(`SELECT name, favorite FROM tasks WHERE id = 't1'`).get()).toEqual({
      name: 'old',
      favorite: 0,
    });
  });
});

describe('runMigrations: sidebar tabs', () => {
  it('adds sidebar_tabs to an install from before it, null for its tasks, and keeps a choice on the next start', () => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 'old', 'b', '/w')`,
    ).run();
    db.exec(`ALTER TABLE tasks DROP COLUMN sidebar_tabs`);
    const row = () => db.prepare(`SELECT name, sidebar_tabs FROM tasks WHERE id = 't1'`).get();

    runMigrations({ hasGit: () => false }, db);
    expect(row()).toEqual({ name: 'old', sidebar_tabs: null });
    db.prepare(`UPDATE tasks SET sidebar_tabs = '{"prs":"hide"}'`).run();
    runMigrations({ hasGit: () => false }, db);
    expect(row()).toEqual({ name: 'old', sidebar_tabs: '{"prs":"hide"}' });
  });
});

describe('runMigrations: accounts', () => {
  it('puts the tasks of an install from before them in the default account, whose name a next start keeps', () => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, job_id) VALUES ('t1', 'p1', 'old', 'b', '/w', 'j')`,
    ).run();
    db.exec(
      `ALTER TABLE tasks DROP COLUMN session_home; ALTER TABLE tasks DROP COLUMN spare_transcript;
       ALTER TABLE tasks DROP COLUMN spare_stays;
       DROP TABLE accounts`,
    );

    runMigrations({ hasGit: () => false }, db);
    expect(
      db.prepare(`SELECT job_id, session_home, spare_transcript, spare_stays FROM tasks`).get(),
    ).toEqual({
      job_id: 'j',
      session_home: 'default',
      spare_transcript: null,
      spare_stays: 0,
    });
    db.prepare(`UPDATE accounts SET name = 'Me'`).run();
    runMigrations({ hasGit: () => false }, db);
    expect(db.prepare(`SELECT * FROM accounts`).all()).toEqual([
      { id: 'default', name: 'Me', config_dir: null },
    ]);
  });
});

describe('runMigrations: a pending first prompt', () => {
  it('adds pending_prompt to an install from before it, null for its tasks, and keeps one on the next start', () => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 'old', 'b', '/w')`,
    ).run();
    db.exec(`ALTER TABLE tasks DROP COLUMN pending_prompt`);
    const row = () => db.prepare(`SELECT name, pending_prompt FROM tasks WHERE id = 't1'`).get();

    runMigrations({ hasGit: () => false }, db);
    expect(row()).toEqual({ name: 'old', pending_prompt: null });
    db.prepare(`UPDATE tasks SET pending_prompt = 'Go.'`).run();
    runMigrations({ hasGit: () => false }, db);
    expect(row()).toEqual({ name: 'old', pending_prompt: 'Go.' });
  });

  it('keeps a prompt from before Dash stored since when it waits, which then nothing says', () => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, pending_prompt) VALUES ('t1', 'p1', 'old', 'b', '/w', 'Go.')`,
    ).run();
    db.exec(`ALTER TABLE tasks DROP COLUMN pending_prompt_since`);

    runMigrations({ hasGit: () => false }, db);
    expect(
      db.prepare(`SELECT pending_prompt, pending_prompt_since FROM tasks WHERE id = 't1'`).get(),
    ).toEqual({ pending_prompt: 'Go.', pending_prompt_since: null });
  });
});

describe('runMigrations: PR review draft columns on diff comments', () => {
  type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
  const column = (name: string) =>
    (db.prepare(`PRAGMA table_info(diff_editor_comments)`).all() as Col[]).find(
      (c) => c.name === name,
    );

  it('adds side, reply_to and author, idempotently', () => {
    runMigrations({ hasGit: () => false }, db);
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();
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
    runMigrations({ hasGit: () => false }, db);
    db.exec(`ALTER TABLE projects DROP COLUMN memory_seen_at`); // as a DB from before the badge
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();

    const before = Date.now();
    runMigrations({ hasGit: () => false }, db);
    expect(seenAt('p1')).toBeGreaterThanOrEqual(before);

    db.prepare(`UPDATE projects SET memory_seen_at = 5 WHERE id = 'p1'`).run();
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();
    expect(seenAt('p1')).toBe(5);
  });
});

describe('runMigrations: worktree script columns', () => {
  const columns = (table: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

  it('drops them from a DB that has them, keeps the rows, and runs again cleanly', () => {
    runMigrations({ hasGit: () => false }, db);
    // As a DB from before the scripts went.
    db.exec(`ALTER TABLE projects ADD COLUMN worktree_setup_script TEXT`);
    db.exec(`ALTER TABLE tasks ADD COLUMN setup_script TEXT`);
    db.exec(`ALTER TABLE tasks ADD COLUMN teardown_script TEXT`);
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path) VALUES ('t1', 'p1', 't1', 'b', '/w')`,
    ).run();
    db.prepare(`UPDATE tasks SET setup_script = 'pnpm install' WHERE id = 't1'`).run();

    runMigrations({ hasGit: () => false }, db);
    expect(columns('projects')).not.toContain('worktree_setup_script');
    expect(columns('tasks')).not.toContain('setup_script');
    expect(columns('tasks')).not.toContain('teardown_script');
    expect(db.prepare(`SELECT id FROM tasks`).all()).toEqual([{ id: 't1' }]);

    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();
  });
});

describe('runMigrations: is_git_repo follows the disk at each start', () => {
  const isGit = (id: string) =>
    (db.prepare(`SELECT is_git_repo AS g FROM projects WHERE id = ?`).get(id) as { g: number }).g;

  beforeEach(() => {
    runMigrations({ hasGit: () => false }, db);
    db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo) VALUES ('a', 'a', '/a', 0)`,
    ).run();
    db.prepare(
      `INSERT INTO projects (id, name, path, is_git_repo) VALUES ('b', 'b', '/b', 1)`,
    ).run();
  });

  it('sets each project from hasGit', () => {
    runMigrations({ hasGit: (dir) => dir === '/a' }, db);
    expect([isGit('a'), isGit('b')]).toEqual([1, 0]);
  });

  it('follows the disk again on the next start', () => {
    runMigrations({ hasGit: (dir) => dir === '/a' }, db);
    runMigrations({ hasGit: () => true }, db);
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
    runMigrations({ hasGit: () => false }, db);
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

    runMigrations({ hasGit: () => false }, db);
    expect(column()).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '1' });
    const revisions = () =>
      db.prepare(`SELECT id, revision, updated_at FROM diff_editor_comments ORDER BY id`).all();
    expect(revisions()).toEqual([
      { id: 'old1', revision: 1, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 'old2', revision: 1, updated_at: '2026-01-01T00:00:00.000Z' },
    ]);

    db.exec(`UPDATE diff_editor_comments SET revision = 7 WHERE id = 'old1'`);
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();
    expect(revisions()).toMatchObject([{ revision: 7 }, { revision: 1 }]);
  });

  it('adds the column only where it is missing: another error stops the start', () => {
    runMigrations({ hasGit: () => false }, db);
    db.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const exec = db.exec.bind(db);
    vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
      if (sql.includes('ADD COLUMN revision')) throw new Error('disk I/O error');
      return exec(sql);
    });
    expect(() => runMigrations({ hasGit: () => false }, db)).toThrow('disk I/O error');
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
    runMigrations({ hasGit: () => false }, db);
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
    runMigrations({ hasGit: () => false }, db);
    for (const col of DEAD_COLUMNS) expect(columns('tasks')).not.toContain(col);
    expect(columns('tasks')).toContain('status');
    for (const table of DEAD_TABLES) expect(tables()).not.toContain(table);
  });

  it('carries auto-approve over, then drops it from an older database, keeping the tasks', () => {
    legacyDatabase();
    runMigrations({ hasGit: () => false }, db);

    for (const col of DEAD_COLUMNS) expect(columns('tasks')).not.toContain(col);
    for (const table of DEAD_TABLES) expect(tables()).not.toContain(table);
    expect(db.prepare(`SELECT id, permission_mode FROM tasks ORDER BY id`).all()).toEqual([
      { id: 'careful', permission_mode: 'default' },
      { id: 'yolo', permission_mode: 'bypassPermissions' },
    ]);
    expect(() => runMigrations({ hasGit: () => false }, db)).not.toThrow();
  });

  it('drops what an older build re-added to a migrated database, leaving its rows', () => {
    runMigrations({ hasGit: () => false }, db);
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

    runMigrations({ hasGit: () => false }, db);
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
    runMigrations({ hasGit: () => false }, db);
    db.exec(`ALTER TABLE tasks DROP COLUMN sort_order`); // as a DB from before the column
    db.prepare(`INSERT INTO projects (id, name, path) VALUES ('p1', 'p', '/repo')`).run();
    const insert = db.prepare(
      `INSERT INTO tasks (id, project_id, name, branch, path, created_at) VALUES (?, 'p1', ?, 'b', ?, ?)`,
    );
    insert.run('old', 'old', '/w1', '2026-01-01');
    insert.run('new', 'new', '/w2', '2026-02-01');

    runMigrations({ hasGit: () => false }, db);
    expect(order()).toEqual([
      { id: 'new', n: 0 },
      { id: 'old', n: 1 },
    ]);

    // A start with every task at 0 (as two moved to the top) leaves the order alone.
    db.exec(`UPDATE tasks SET sort_order = 0`);
    runMigrations({ hasGit: () => false }, db);
    expect(order()).toEqual([
      { id: 'new', n: 0 },
      { id: 'old', n: 0 },
    ]);
  });
});
