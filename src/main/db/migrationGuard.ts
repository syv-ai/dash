import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type Database from 'better-sqlite3';
import { runMigrations, USER_VERSION, type MigrationPorts } from './migrate';
import { ExpectedError } from '@shared/caught';

/** What a start may do to a database another Dash build also opens: refuse to change its schema, or back it up first. */
export type SharedMigration = 'refuse' | 'backup';

/** A start refused to migrate a shared database; `changes` names what would have changed. */
export class MigrationRefusedError extends ExpectedError {
  constructor(readonly changes: readonly string[]) {
    super(`Migrating would change ${changes.join(', ')}`);
    this.name = 'MigrationRefusedError';
  }
}

/**
 * Before migrating a database another Dash build also opens (the installed
 * app's, under `--real-data`). One newer than this build (its `user_version`
 * above `USER_VERSION`) is refused either way: this build's code would run on
 * a schema it doesn't know. Else, when the migrations would change it,
 * `'refuse'` throws `MigrationRefusedError` and `'backup'` first copies it
 * beside itself (`app.db.before-migrate-<time>`, logged before migrating).
 *
 * "Would change" means its schema or `user_version` (`pendingSchemaChanges`):
 * a data-only step is invisible here, which is why `runMigrations` holds every
 * one-time data migration to a `user_version` bump or a schema change.
 */
export function guardSharedMigration(
  db: Database.Database,
  shared: SharedMigration,
  ports: MigrationPorts,
): void {
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version > USER_VERSION) {
    throw new Error(
      `${db.name} is at user_version ${version}, newer than this build knows (${USER_VERSION}). Update this branch, or use the installed Dash.`,
    );
  }
  const changes = pendingSchemaChanges(db, ports);
  if (changes.length === 0) return;
  if (shared === 'refuse') throw new MigrationRefusedError(changes);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(path.dirname(db.name), `app.db.before-migrate-${stamp}`);
  backupDatabase(db, dest);
  console.info(`[db] Backed up ${db.name} to ${dest} before migrating it`);
}

type Schema = Map<string, string>;

function schemaOf(db: Database.Database): Schema {
  const rows = db
    .prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'`)
    .all() as { type: string; name: string; sql: string | null }[];
  const schema: Schema = new Map(rows.map((r) => [`${r.type} ${r.name}`, r.sql ?? '']));
  schema.set('user_version', String(db.pragma('user_version', { simple: true })));
  return schema;
}

/**
 * What migrating `db` would change in its schema (its objects and
 * `user_version`), as `<type> <name> (added|changed|dropped)`. The migrations
 * run on a throwaway copy; `db` itself is not written. (A `serialize`d copy
 * won't do: a WAL database's header makes the in-memory one unopenable.)
 */
function pendingSchemaChanges(db: Database.Database, ports: MigrationPorts): string[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-migration-preview-'));
  try {
    const dest = path.join(dir, 'app.db');
    backupDatabase(db, dest);
    const BetterSqlite3: typeof Database = require('better-sqlite3');
    const copy = new BetterSqlite3(dest);
    try {
      const before = schemaOf(copy);
      runMigrations(ports, copy);
      return schemaChanges(before, schemaOf(copy));
    } finally {
      copy.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function schemaChanges(before: Schema, after: Schema): string[] {
  const changes: string[] = [];
  for (const [key, sql] of after) {
    if (!before.has(key)) changes.push(`${key} (added)`);
    else if (before.get(key) !== sql) changes.push(`${key} (changed)`);
  }
  for (const key of before.keys()) if (!after.has(key)) changes.push(`${key} (dropped)`);
  return changes;
}

/**
 * Copy `db` to `dest` as one consistent snapshot (`VACUUM INTO`, which also
 * folds in the WAL), readable by the user only like the database itself. A
 * copy that failed part way is removed.
 */
function backupDatabase(db: Database.Database, dest: string): void {
  try {
    db.prepare('VACUUM INTO ?').run(dest);
    fs.chmodSync(dest, 0o600);
  } catch (err) {
    fs.rmSync(dest, { force: true });
    throw err;
  }
}
