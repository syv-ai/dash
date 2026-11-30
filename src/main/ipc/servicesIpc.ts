import { handle } from './handle';
import { z } from 'zod';
import { getServiceRunner } from '@main/services/session';
import type { PortSource } from '@shared/types';

const taskPortSchema = z.looseObject({
  id: z.string(),
  taskId: z.string(),
  label: z.string(),
  envVar: z.string().nullable(),
  defaultPort: z.number().nullable(),
  hostPort: z.number(),
  source: z.enum(['fixed', 'hash', 'override', 'probe'] satisfies PortSource[]),
  runCommand: z.string().nullable(),
  stopCommand: z.string().nullable(),
  logsCommand: z.string().nullable(),
  cwd: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const serviceRequestSchema = z.discriminatedUnion('op', [
  z.object({ taskId: z.string(), op: z.enum(['start', 'stop', 'logs']), port: taskPortSchema }),
  z.object({ taskId: z.string(), op: z.enum(['startAll', 'stopAll']) }),
]);

export function registerServicesIpc(): void {
  handle('ports:service:run', [serviceRequestSchema], async (_e, req) => {
    const runner = getServiceRunner();
    switch (req.op) {
      case 'startAll':
      case 'stopAll':
        // The runner toasts a run-all's failures itself (D166).
        await runner[req.op](req.taskId);
        return { success: true as const };
      default: {
        const r = await runner[req.op](req.taskId, req.port);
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
