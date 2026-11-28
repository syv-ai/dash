import { DatabaseService } from '@main/db';
import { IpcError } from './validate';

/**
 * The path, if it is one of Dash's projects; else a VALIDATION IpcError, so the
 * renderer can't point a project channel at an arbitrary folder.
 */
export function dashProject(channel: string, projectPath: string): string {
  if (!DatabaseService.getProjects().some((p) => p.path === projectPath)) {
    throw new IpcError(
      `Invalid IPC arguments for ${channel}: projectPath is not a Dash project`,
      'VALIDATION',
    );
  }
  return projectPath;
}
