import { handle } from './handle';
import { z } from 'zod';
import { getServiceRunner } from '@main/services/session';
import { IpcError } from './validate';
import { knownTask } from './known';

const serviceRequestSchema = z.discriminatedUnion('op', [
  z.object({ taskId: z.string(), op: z.enum(['start', 'stop', 'logs']), label: z.string() }),
  z.object({ taskId: z.string(), op: z.enum(['startAll', 'stopAll']) }),
]);

export function registerServicesIpc(): void {
  handle('ports:service:run', [serviceRequestSchema], async (_e, req) => {
    const runner = getServiceRunner();
    knownTask(req.taskId);
    switch (req.op) {
      case 'startAll':
      case 'stopAll':
        // The runner toasts a run-all's failures itself.
        await runner[req.op](req.taskId);
        return { success: true as const };
      default: {
        // The row, not the renderer's copy of it: its commands are what runs.
        const port = runner.findPort(req.taskId, req.label);
        if (!port) throw new IpcError(`No service ${req.label} in task ${req.taskId}`, 'NOT_FOUND');
        const r = await runner[req.op](req.taskId, port);
        return r.ok
          ? { success: true as const }
          : { success: false as const, error: r.message ?? `${req.op} failed` };
      }
    }
  });
  handle('ports:service:status', [z.string()], (_e, taskId) => {
    return { success: true as const, data: getServiceRunner().status(taskId) };
  });
  handle('ports:service:releaseTab', [z.string(), z.string()], (_e, taskId, tabId) => {
    getServiceRunner().releaseTab(taskId, tabId);
    return { success: true as const };
  });
}
