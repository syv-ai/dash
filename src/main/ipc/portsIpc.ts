import { handle } from './handle';
import { shell } from 'electron';
import { z } from 'zod';
import { ipcError } from './validate';
import {
  WorkspacePortsRuntime,
  portLivenessService,
  ensureWatching as ensurePortsConfigWatch,
} from '@main/services/ports';
import { DatabaseService } from '@main/db';

import { isWatched, release, watchFor } from '@main/utils/senderWatches';

const watchKey = (taskId: string) => `ports:${taskId}`;

/** Probe the task's ports, if a page watches it; a list alone starts no probing. */
function rearm(taskId: string, ports: { hostPort: number }[]): void {
  if (!isWatched(watchKey(taskId))) return;
  portLivenessService.watchTask(
    taskId,
    ports.map((p) => p.hostPort),
  );
}

export function registerPortsIpc(): void {
  handle('ports:list', [z.string()], (_event, taskId) => {
    const data = WorkspacePortsRuntime.getPortsForTask(taskId);
    // The port set may have changed since the watch began (a config edit).
    rearm(taskId, data);
    return { success: true, data };
  });

  handle('ports:refresh', [z.string()], (_event, taskId) => {
    const task = DatabaseService.getTask(taskId);
    if (!task) return ipcError(`Task ${taskId} not found`, 'NOT_FOUND');
    const data = WorkspacePortsRuntime.setupTask({
      taskId,
      worktreePath: task.path,
    });
    rearm(taskId, data);
    // .dash/ may have just appeared (post-onboarding agent write); idempotent.
    ensurePortsConfigWatch(taskId, task.path);
    return { success: true, data };
  });

  // Liveness snapshot for the focused task — useful for restoring state after
  // a renderer reload without waiting for the next 2s tick.
  handle('ports:liveness:get', [z.string()], (_event, taskId) => {
    return { success: true, data: portLivenessService.getStates(taskId) };
  });

  // The drawer shows the task: probe its ports' liveness until the page lets
  // go (unwatch), reloads or closes (`senderWatches`). Also arms the task's
  // config watch on .dash/ports.json, which lives for the task, so external
  // edits reach the drawer; armed on every watch, as .dash/ may appear late.
  handle('ports:watch', [z.string()], (event, taskId) => {
    const task = DatabaseService.getTask(taskId);
    if (!task) return ipcError(`Task ${taskId} not found`, 'NOT_FOUND');
    ensurePortsConfigWatch(taskId, task.path);
    watchFor(event.sender, watchKey(taskId), () => {
      portLivenessService.watchTask(
        taskId,
        WorkspacePortsRuntime.getPortsForTask(taskId).map((p) => p.hostPort),
      );
      return () => portLivenessService.unwatchTask(taskId);
    });
    return { success: true };
  });

  handle('ports:unwatch', [z.string()], (event, taskId) => {
    release(event.sender, watchKey(taskId));
    return { success: true };
  });

  handle('ports:openUrl', [z.number()], (_event, port) => {
    void shell.openExternal(`http://localhost:${port}`);
    return { success: true };
  });
}
