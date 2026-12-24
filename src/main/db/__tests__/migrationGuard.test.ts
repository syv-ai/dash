import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations, USER_VERSION } from '../migrate';
import { DatabaseService } from '../DatabaseService';

let raw: Database.Database;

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

/** Open the app's database as a run that shares it with another build. */
function start(shared: 'refuse' | 'backup'): void {
  new DatabaseService({ open: () => raw }).initialize({
    ...ports,
    shared,
    watches: { syncMemoryWatches: () => {}, syncGitPresenceWatches: () => {} },
  });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-migration-guard-'));
});

afterEach(() => {
  raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const backups = () => fs.readdirSync(dir).filter((f) => f.startsWith('app.db.before-migrate-'));

function refusal(shared: 'refuse' | 'backup'): unknown {
  try {
    start(shared);
  } catch (err) {
    return err;
  }
  return null;
}

describe('DatabaseService.initialize on a shared database', () => {
  it('starts on a database this build already migrated, with no backup', () => {
    raw = openMigrated();
    start('refuse');
    expect(backups()).toEqual([]);
  });

  it('refuses to migrate an older database, naming what would change, and leaves it as it was, closed', () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    expect(refusal('refuse')).toMatchObject({
      name: 'MigrationRefusedError',
      changes: ['table diff_editor_comments (changed)'],
    });
    expect(raw.open).toBe(false);
    expect(fs.existsSync(path.join(dir, 'app.db-wal'))).toBe(false);
    raw = new Database(path.join(dir, 'app.db'));
    expect(columns(raw, 'diff_editor_comments')).not.toContain('revision');
  });

  it('sees the move to token totals per session', () => {
    raw = openMigrated();
    raw.exec(`
      ALTER TABLE task_sessions DROP COLUMN total_tokens;
      ALTER TABLE task_sessions DROP COLUMN total_cost_usd;
      PRAGMA user_version = 1;
    `);
    expect(refusal('refuse')).toMatchObject({
      changes: ['table task_sessions (changed)', 'user_version (changed)'],
    });
  });

  it('sees a one-time data migration by its user_version bump', () => {
    raw = openMigrated();
    raw.pragma('user_version = 0');
    expect(refusal('refuse')).toMatchObject({ changes: ['user_version (changed)'] });
  });

  it('refuses a database newer than this build, even with --migrate', () => {
    raw = openMigrated();
    raw.pragma(`user_version = ${USER_VERSION + 1}`);
    expect(refusal('backup')).toEqual(
      expect.objectContaining({ message: expect.stringContaining('newer than this build') }),
    );
    expect(backups()).toEqual([]);
  });

  it('backs an older database up beside itself, readable by the user only, before migrating it', () => {
    raw = openMigrated();
    raw.exec(`ALTER TABLE diff_editor_comments DROP COLUMN revision`);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    start('backup');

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
