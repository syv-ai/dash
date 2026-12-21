import type { Database, Statement } from 'better-sqlite3';
import { getRawDb } from '@main/db';
import type { PrRef, PullRequestInfo, PullRequestState } from '@shared/pr';

/** A linked PR as last read from its forge. */
export type PrSnapshot = Pick<PullRequestInfo, 'title' | 'url' | 'state'>;

/** A PR linked to a task, with its snapshot; null until it was read. */
export interface TaskPrLink extends PrRef {
  snapshot: PrSnapshot | null;
}

/** The PRs linked to a task beyond its branch's own (`task_prs`). */
export interface TaskPrsRepo {
  /** Newest link first. */
  list(taskId: string): TaskPrLink[];
  /** Link `pr`, with its snapshot when at hand (which replaces the one an
   *  existing link has); false when it was already linked. */
  add(taskId: string, pr: PrRef, snapshot: PrSnapshot | null): boolean;
  /** Write fresh snapshots of those of `prs` that are linked to the task. */
  update(taskId: string, prs: readonly (PrRef & PrSnapshot)[]): void;
  /** False when the PR wasn't linked. */
  remove(taskId: string, pr: PrRef): boolean;
}

interface Row {
  provider: string;
  number: number;
  title: string | null;
  url: string | null;
  state: string | null;
}

const STATES: readonly PullRequestState[] = ['open', 'merged', 'closed'];

/** A row as a link; a provider or state Dash never writes fails loudly
 *  rather than reading as another. */
function linkOf(row: Row): TaskPrLink {
  if (row.provider !== 'github' && row.provider !== 'ado') {
    throw new Error(`task_prs: unknown provider '${row.provider}'`);
  }
  if (row.state !== null && !STATES.includes(row.state as PullRequestState)) {
    throw new Error(`task_prs: unknown state '${row.state}'`);
  }
  const { provider, number, title, url, state } = row;
  return {
    provider,
    number,
    snapshot:
      state === null
        ? null
        : { title: title ?? '', url: url ?? '', state: state as PullRequestState },
  };
}

/** The one owner of the linked-PR SQL. */
export function createTaskPrsRepo(db: Database): TaskPrsRepo {
  const s: Record<string, Statement> = {
    // rowid breaks a tie between links made in the same millisecond.
    list: db.prepare(
      `SELECT provider, number, title, url, state FROM task_prs WHERE task_id = ?
        ORDER BY linked_at DESC, rowid DESC`,
    ),
    add: db.prepare(
      `INSERT OR IGNORE INTO task_prs (task_id, provider, number, linked_at) VALUES (?, ?, ?, ?)`,
    ),
    update: db.prepare(
      `UPDATE task_prs SET title = ?, url = ?, state = ?
        WHERE task_id = ? AND provider = ? AND number = ?`,
    ),
    remove: db.prepare(`DELETE FROM task_prs WHERE task_id = ? AND provider = ? AND number = ?`),
  };
  const write = (taskId: string, pr: PrRef & PrSnapshot) =>
    s.update!.run(pr.title, pr.url, pr.state, taskId, pr.provider, pr.number);
  return {
    list(taskId) {
      return (s.list!.all(taskId) as Row[]).map(linkOf);
    },
    add(taskId, pr, snapshot) {
      const added =
        s.add!.run(taskId, pr.provider, pr.number, new Date().toISOString()).changes > 0;
      if (snapshot) write(taskId, { ...pr, ...snapshot });
      return added;
    },
    update: db.transaction((taskId: string, prs: readonly (PrRef & PrSnapshot)[]) => {
      for (const pr of prs) write(taskId, pr);
    }),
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
