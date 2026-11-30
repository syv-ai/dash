import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type Database from 'better-sqlite3';
import * as schema from './schema';
import { realData } from '@main/utils/realData';

let db: BetterSQLite3Database<typeof schema> | null = null;
let rawDb: Database.Database | null = null;

export function getDb(): BetterSQLite3Database<typeof schema> {
  if (!db) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return db;
}

export function getRawDb(): Database.Database | null {
  return rawDb;
}

function getDbPath(): string {
  const userDataPath = app.getPath('userData');

  // Ensure directory exists
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }

  return path.join(userDataPath, 'app.db');
}

/**
 * The data folder and the database (tasks' env vars among it) readable by the
 * user only: created under the default umask, they are 0755/0644. A folder
 * named by `DASH_USER_DATA_DIR` is the person's own, and under `--real-data`
 * the installed app's, so only the files are tightened there. POSIX only;
 * Windows relies on the profile folder's ACL.
 */
function restrictToOwner(dir: string, dbPath: string): void {
  if (process.platform === 'win32') return;
  try {
    if (!process.env.DASH_USER_DATA_DIR && realData() === 'off') fs.chmodSync(dir, 0o700);
    for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
    }
  } catch (err) {
    console.warn('[db] could not restrict the data folder to its owner:', err);
  }
}

export function initDb(): BetterSQLite3Database<typeof schema> {
  if (db) return db;

  const BetterSqlite3 = require('better-sqlite3');
  const dbPath = getDbPath();

  rawDb = new BetterSqlite3(dbPath) as Database.Database;

  // Set pragmas
  rawDb.pragma('journal_mode = WAL');
  rawDb.pragma('busy_timeout = 5000');
  rawDb.pragma('foreign_keys = ON');
  restrictToOwner(path.dirname(dbPath), dbPath);

  db = drizzle(rawDb, { schema });
  return db;
}
