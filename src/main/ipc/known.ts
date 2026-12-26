import { databaseService } from '@main/db';
import { accountsService, type ClaudeHome } from '@main/services/claude';
import type { Project, StoredTask } from '@shared/types';
import { IpcError } from './validate';

// A channel that names a project, task or account answers only for one Dash has, so the
// renderer can't point it at an arbitrary folder. NOT_FOUND, not VALIDATION:
// the argument is well-formed and names nothing Dash has.

/** One of Dash's projects (the orchestrator's too), by id or path; else an IpcError NOT_FOUND. */
export function knownProject(by: { id: string } | { path: string }): Project {
  const project =
    'id' in by ? databaseService.getProject(by.id) : databaseService.getProjectAt(by.path);
  if (!project) {
    throw new IpcError(`No Dash project ${'id' in by ? by.id : by.path}`, 'NOT_FOUND');
  }
  return project;
}

/** One of Dash's tasks; else an IpcError NOT_FOUND. */
export function knownTask(taskId: string): StoredTask {
  const task = databaseService.getTask(taskId);
  if (!task) throw new IpcError(`No Dash task ${taskId}`, 'NOT_FOUND');
  return task;
}

/** The home of one of Dash's Claude accounts; else an IpcError NOT_FOUND. */
export function knownHome(accountId: string): ClaudeHome {
  const home = accountsService.home(accountId);
  if (!home) throw new IpcError('That account is no longer in Dash', 'NOT_FOUND');
  return home;
}
