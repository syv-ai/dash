import type { LevelPlace } from '@shared/leveledSettings';
import { jobKey, type JobRef } from '@shared/supervisor';
import type { Task } from '@shared/types';
import { databaseService } from '@main/db';
import { levelValue } from '@main/services/levels';
import { accountsService } from './AccountsService';
import { DEFAULT_HOME, type ClaudeHome } from './claudePaths';

/** Which home is a task's, a project's or the app's. With one account all are `DEFAULT_HOME`, unasked. */

/** Every home Dash knows of. */
export function claudeHomes(): readonly ClaudeHome[] {
  return accountsService.allHomes();
}

/** The home of the account a session started at `place` would run on, by the levels. */
export function homeAt(place: LevelPlace): ClaudeHome {
  if (accountsService.isOnlyDefault()) return DEFAULT_HOME;
  return accountsService.home(levelValue('account', place).value) ?? DEFAULT_HOME;
}

/** A task by its id, or its row where the caller has it. */
type TaskOrId = string | Pick<Task, 'id' | 'sessionHome'>;

/**
 * Where the task's job and conversation are, whatever the levels say now; while
 * it has neither, where its next start puts them (a first hook comes before
 * Dash has its job on record). Never throws: a task that is gone is answered
 * for as the app is.
 */
export function homeOf(task: TaskOrId): ClaudeHome {
  if (accountsService.isOnlyDefault()) return DEFAULT_HOME;
  const row = typeof task === 'string' ? databaseService.getTask(task) : task;
  if (!row) return appHome();
  if (row.sessionHome) return accountsService.home(row.sessionHome) ?? DEFAULT_HOME;
  return homeAt({ scope: 'task', id: row.id });
}

/** Where the task's next start goes: to its conversation, as Dash moves none between accounts. */
export const startHomeOf = (task: TaskOrId): ClaudeHome => homeOf(task);

/** The home a new session in the project starts in, whose memory and commands are the project's. */
export const homeOfProject = (id: string): ClaudeHome => homeAt({ scope: 'project', id });

/** The home of what belongs to no task and no project. */
export const appHome = (): ClaudeHome => homeAt({ scope: 'app' });

/** A background session. Its id is its home's own: another home can hold the same. */
export interface ClaudeJob {
  home: ClaudeHome;
  id: string;
}

/** The task's job; null when it has none. */
export function jobOf(
  task: Pick<Task, 'id' | 'jobId' | 'sessionHome'> | undefined,
): ClaudeJob | null {
  return task?.jobId ? { home: homeOf(task), id: task.jobId } : null;
}

/** The job as the renderer and a listing name it. */
export const refOf = (job: ClaudeJob): JobRef => ({ home: job.home.id, jobId: job.id });

/** The job as `sessionsByJob` keys it. */
export const keyOf = (job: ClaudeJob): string => jobKey(refOf(job));
