import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type Database from 'better-sqlite3';
import { runMigrations, type MigrationPorts } from './migrate';

/** What a start may do to a database another Dash build also opens: refuse to change its schema, or back it up first. */
export type SharedMigration = 'refuse' | 'backup';

/** A start refused to migrate a shared database; `changes` names what would have changed. */
export class MigrationRefusedError extends Error {
  constructor(readonly changes: readonly string[]) {
    super(`Migrating would change ${changes.join(', ')}`);
    this.name = 'MigrationRefusedError';
  }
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
export function pendingSchemaChanges(db: Database.Database, ports: MigrationPorts): string[] {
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

/** Copy `db` to `dest` as one consistent snapshot (`VACUUM INTO`, which also folds in the WAL). */
export function backupDatabase(db: Database.Database, dest: string): void {
  db.prepare('VACUUM INTO ?').run(dest);
}
