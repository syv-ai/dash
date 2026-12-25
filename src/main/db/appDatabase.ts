import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import type Database from 'better-sqlite3';
import { caught } from '@shared/caught';
import { realData } from '@main/utils/realData';

function getDbPath(): string {
  const userDataPath = app.getPath('userData');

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
    caught('db.restrictToOwner', err, 'the data folder is not restricted to its owner');
  }
}

/** Open the app's database in the data folder, with its pragmas, readable by its owner only. */
export function openAppDatabase(): Database.Database {
  const BetterSqlite3 = require('better-sqlite3');
  const dbPath = getDbPath();

  const rawDb = new BetterSqlite3(dbPath) as Database.Database;
  rawDb.pragma('journal_mode = WAL');
  rawDb.pragma('busy_timeout = 5000');
  rawDb.pragma('foreign_keys = ON');
  restrictToOwner(path.dirname(dbPath), dbPath);
  return rawDb;
}
