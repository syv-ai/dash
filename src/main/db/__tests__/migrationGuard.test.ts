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

import { runMigrations, USER_VERSION } from '../migrate';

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
  return { start };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-migration-guard-'));
});

afterEach(() => {
  raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const backups = () => fs.readdirSync(dir).filter((f) => f.startsWith('app.db.before-migrate-'));

async function refusal(shared: 'refuse' | 'backup'): Promise<unknown> {
  const { start } = await initialize(shared);
  try {
    start();
  } catch (err) {
    return err;
  }
  return null;
}

describe('DatabaseService.initialize on a shared database', () => {
  it('starts on a database this build already migrated, with no backup', async () => {
    raw = openMigrated();
    const { start } = await initialize('refuse');
    start();
    expect(backups()).toEqual([]);
  });

  it('refuses to migrate an older database, naming what would change, and leaves it as it was', async () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    expect(await refusal('refuse')).toMatchObject({
      name: 'MigrationRefusedError',
      changes: ['table diff_editor_comments (changed)'],
    });
    expect(columns(raw, 'diff_editor_comments')).not.toContain('revision');
  });

  it('sees a one-time data migration by its user_version bump', async () => {
    raw = openMigrated();
    raw.pragma('user_version = 0');
    expect(await refusal('refuse')).toMatchObject({ changes: ['user_version (changed)'] });
  });

  it('refuses a database newer than this build, even with --migrate', async () => {
    raw = openMigrated();
    raw.pragma(`user_version = ${USER_VERSION + 1}`);
    expect(await refusal('backup')).toEqual(
      expect.objectContaining({ message: expect.stringContaining('newer than this build') }),
    );
    expect(backups()).toEqual([]);
  });

  it('backs an older database up beside itself, readable by the user only, before migrating it', async () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const { start } = await initialize('backup');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    start();

    const [backup] = backups().map((f) => path.join(dir, f));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(backup!));
    warn.mockRestore();
    expect(columns(raw, 'diff_editor_comments')).toContain('revision');
    if (process.platform !== 'win32') expect(fs.statSync(backup!).mode & 0o777).toBe(0o600);
    const copy = new Database(backup!, { readonly: true });
    expect(columns(copy, 'diff_editor_comments')).not.toContain('revision');
    copy.close();
  });
});
