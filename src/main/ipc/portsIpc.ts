import { handle } from './handle';
import { z } from 'zod';
import { IpcError, ipcError } from './validate';
import type { LinksPort } from './ports';
import type { WatchTopicDef } from './watchIpc';
import {
  WorkspacePortsRuntime,
  portLivenessService,
  ensureWatching as ensurePortsConfigWatch,
} from '@main/services/ports';
import { DatabaseService } from '@main/db';
import { isWatched } from '@main/utils/senderWatches';

const watchKey = (taskId: string) => `ports:${taskId}`;

/** Probe the task's ports, if a page watches it; a list alone starts no probing. */
function rearm(taskId: string, ports: { hostPort: number }[]): void {
  if (!isWatched(watchKey(taskId))) return;
  portLivenessService.watchTask(
    taskId,
    ports.map((p) => p.hostPort),
  );
}

/**
 * The task's port liveness, probed while the page holds it. Every hold arms the
 * task's .dash/ports.json watch, as .dash/ may appear late.
 */
export const portsWatch: WatchTopicDef<'ports'> = {
  key: ({ taskId }) => watchKey(taskId),
  admit: ({ taskId }) => {
    const task = DatabaseService.getTask(taskId);
    if (!task) throw new IpcError(`Task ${taskId} not found`, 'NOT_FOUND');
    ensurePortsConfigWatch(taskId, task.path);
  },
  start: ({ taskId }) => {
    portLivenessService.watchTask(
      taskId,
      WorkspacePortsRuntime.getPortsForTask(taskId).map((p) => p.hostPort),
    );
    return () => portLivenessService.unwatchTask(taskId);
  },
};

export function registerPortsIpc(links: Pick<LinksPort, 'openWeb'>): void {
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

  handle('ports:openUrl', [z.number().int().min(1).max(65535)], async (_event, port) => {
    await links.openWeb(`http://localhost:${port}`);
    return { success: true };
  });
}
