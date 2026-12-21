import type { Database, Statement } from 'better-sqlite3';
import { getRawDb } from '@main/db';
import type { PrRef } from '@shared/pr';

/** How a PR came to be linked: opened from the task's session, or named by
 *  a person or an agent (`dashctl tasks link --pr`). */
export type TaskPrSource = 'session' | 'manual';

/** The PRs linked to a task beyond its branch's own (`task_prs`). */
export interface TaskPrsRepo {
  /** Newest link first. */
  list(taskId: string): PrRef[];
  /** False when the PR was already linked. */
  add(taskId: string, pr: PrRef, source: TaskPrSource): boolean;
  /** False when the PR wasn't linked. */
  remove(taskId: string, pr: PrRef): boolean;
}

/** The one owner of the linked-PR SQL. */
export function createTaskPrsRepo(db: Database): TaskPrsRepo {
  const s: Record<string, Statement> = {
    // rowid breaks a tie between links made in the same millisecond.
    list: db.prepare(
      `SELECT provider, number FROM task_prs WHERE task_id = ? ORDER BY linked_at DESC, rowid DESC`,
    ),
    add: db.prepare(
      `INSERT OR IGNORE INTO task_prs (task_id, provider, number, source, linked_at)
        VALUES (?, ?, ?, ?, ?)`,
    ),
    remove: db.prepare(`DELETE FROM task_prs WHERE task_id = ? AND provider = ? AND number = ?`),
  };
  return {
    list(taskId) {
      return (s.list!.all(taskId) as { provider: string; number: number }[]).map((row) => ({
        provider: row.provider === 'ado' ? 'ado' : 'github',
        number: row.number,
      }));
    },
    add(taskId, pr, source) {
      return (
        s.add!.run(taskId, pr.provider, pr.number, source, new Date().toISOString()).changes > 0
      );
    },
    remove(taskId, pr) {
      return s.remove!.run(taskId, pr.provider, pr.number).changes > 0;
    },
  };
}

let repo: TaskPrsRepo | null = null;

/** The app's repo over its database. */
export function taskPrsRepo(): TaskPrsRepo {
  if (repo) return repo;
  const db = getRawDb();
  if (!db) throw new Error('db unavailable');
  repo = createTaskPrsRepo(db);
  return repo;
}
