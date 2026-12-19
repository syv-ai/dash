import { databaseService } from '@main/db';
import type { Project, StoredTask } from '@shared/types';
import { IpcError } from './validate';

// A channel that names a project or task answers only for one Dash has, so the
// renderer can't point it at an arbitrary folder. NOT_FOUND, not VALIDATION:
// the argument is well-formed and names nothing Dash has.

/** One of Dash's projects, by id or path; else an IpcError NOT_FOUND. */
export function knownProject(by: { id: string } | { path: string }): Project {
  const project = databaseService
    .getProjects()
    .find((p) => ('id' in by ? p.id === by.id : p.path === by.path));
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
