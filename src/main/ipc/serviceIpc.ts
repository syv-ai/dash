import { handle } from './handle';
import { z } from 'zod';
import { getServiceRunner } from '@main/services/session';
import { IpcError } from './validate';
import { knownTask } from './known';
import { toastRenderer } from '@main/utils/toast';

const serviceRequestSchema = z.discriminatedUnion('op', [
  z.object({ taskId: z.string(), op: z.enum(['start', 'stop', 'logs']), label: z.string() }),
  z.object({ taskId: z.string(), op: z.enum(['startAll', 'stopAll']) }),
]);

/** A run that names what main lacks: the runner toasts its own refusals, so
 *  this one, which comes before it, is toasted here too. */
function notFound(title: string, reason: string, key: string): never {
  toastRenderer({ kind: 'error', title, description: reason, key });
  throw new IpcError(reason, 'NOT_FOUND');
}

export function registerServiceIpc(): void {
  handle('service:run', [serviceRequestSchema], async (_e, req) => {
    const runner = getServiceRunner();
    try {
      knownTask(req.taskId);
    } catch (error) {
      if (!(error instanceof IpcError)) throw error;
      notFound("Couldn't find the task", 'Dash no longer has it.', `task:${req.taskId}`);
    }
    switch (req.op) {
      case 'startAll':
      case 'stopAll':
        // The runner toasts every failure itself, a run-all's too.
        await runner[req.op](req.taskId);
        return { success: true };
      default: {
        // The row, not the renderer's copy of it: its commands are what runs.
        const port = runner.findPort(req.taskId, req.label);
        if (!port) {
          notFound(
            `Couldn't find ${req.label}`,
            `The task has no service named ${req.label}.`,
            `service:${req.label}`,
          );
        }
        const r = await runner[req.op](req.taskId, port);
        if (!r.ok) throw new IpcError(r.message ?? `${req.op} failed`, 'UNAVAILABLE');
        return { success: true };
      }
    }
  });
  handle('service:status', [z.string()], (_e, taskId) => {
    return { success: true, data: getServiceRunner().status(taskId) };
  });
  handle('service:releaseTab', [z.string(), z.string()], (_e, taskId, tabId) => {
    getServiceRunner().releaseTab(taskId, tabId);
    return { success: true };
  });
}
