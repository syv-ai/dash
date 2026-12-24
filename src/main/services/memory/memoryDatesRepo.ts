import type { Database } from 'better-sqlite3';
import { databaseService } from '@main/db';

/** When each memory in a folder was added (epoch ms), by file name; null: before Dash first looked. */
export type AddedDates = ReadonlyMap<string, number | null>;

/** What Dash holds of when a project's memories were added, per memory folder. */
export interface MemoryDatesRepo {
  /** Null for a folder never looked at. */
  get(projectId: string, dir: string): AddedDates | null;
  /** Replaces what is held for the folder; nothing for a project that is gone. */
  save(projectId: string, dir: string, added: AddedDates): void;
}

/** The one owner of `memory_dates` SQL. */
export function createMemoryDatesRepo(db: Database): MemoryDatesRepo {
  const get = db.prepare(`SELECT dates FROM memory_dates WHERE project_id = ? AND dir = ?`);
  const save = db.prepare(
    `INSERT INTO memory_dates (project_id, dir, dates)
      SELECT id, ?, ? FROM projects WHERE id = ?
      ON CONFLICT(project_id, dir) DO UPDATE SET dates = excluded.dates`,
  );
  return {
    get(projectId, dir) {
      const row = get.get(projectId, dir) as { dates: string } | undefined;
      return row ? new Map(Object.entries(JSON.parse(row.dates))) : null;
    },
    save(projectId, dir, added) {
      save.run(dir, JSON.stringify(Object.fromEntries(added)), projectId);
    },
  };
}

let repo: MemoryDatesRepo | null = null;

/** The app's repo over its database. */
export function memoryDatesRepo(): MemoryDatesRepo {
  if (repo) return repo;
  repo = createMemoryDatesRepo(databaseService.sqlite());
  return repo;
}
