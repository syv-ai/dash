import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from '../schema';

let raw: Database.Database;
vi.mock('../client', () => ({
  getRawDb: () => raw,
  getDb: () => drizzle(raw, { schema }),
  initDb: () => drizzle(raw, { schema }),
}));

import { runMigrations } from '../migrate';

const ports = { hasGit: () => false };
let dir: string;

/** A WAL database on disk this build has migrated, as the installed app's would be. */
function openMigrated(): Database.Database {
  const db = new Database(path.join(dir, 'app.db'));
  db.pragma('journal_mode = WAL');
  runMigrations(ports, db);
  return db;
}

const columns = (db: Database.Database, table: string) =>
  (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).map(
    (c) => c.name,
  );

/** A fresh db module per test: DatabaseService initializes once per process. */
async function initialize(shared: 'refuse' | 'backup') {
  vi.resetModules();
  const db = await import('..');
  const start = () =>
    db.DatabaseService.initialize({
      ...ports,
      shared,
      watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
    });
  return { start, MigrationRefusedError: db.MigrationRefusedError };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-migration-guard-'));
});

afterEach(() => {
  raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('DatabaseService.initialize on a shared database', () => {
  it('starts on a database this build already migrated, with no backup', async () => {
    raw = openMigrated();
    const { start } = await initialize('refuse');
    expect(start()).toEqual({ backup: null });
  });

  it('refuses to migrate an older database, naming what would change, and leaves it as it was', async () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const { start, MigrationRefusedError } = await initialize('refuse');

    let refused: unknown;
    try {
      start();
    } catch (err) {
      refused = err;
    }

    expect(refused).toBeInstanceOf(MigrationRefusedError);
    expect((refused as InstanceType<typeof MigrationRefusedError>).changes).toEqual([
      'table diff_editor_comments (changed)',
    ]);
    expect(columns(raw, 'diff_editor_comments')).not.toContain('revision');
  });

  it('backs an older database up beside itself before migrating it', async () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const { start } = await initialize('backup');

    const { backup } = start();

    expect(backup && path.dirname(backup)).toBe(dir);
    expect(columns(raw, 'diff_editor_comments')).toContain('revision');
    const copy = new Database(backup!, { readonly: true });
    expect(columns(copy, 'diff_editor_comments')).not.toContain('revision');
    copy.close();
  });
});
