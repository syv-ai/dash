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

export function registerServicesIpc(): void {
  handle('ports:service:start', [z.string(), taskPortSchema], async (_e, taskId, port) => {
    const r = await getServiceRunner().start(taskId, port);
    return r.ok
      ? { success: true as const }
      : { success: false as const, error: r.message ?? 'start failed' };
  });
  handle('ports:service:stop', [z.string(), taskPortSchema], async (_e, taskId, port) => {
    const r = await getServiceRunner().stop(taskId, port);
    return r.ok
      ? { success: true as const }
      : { success: false as const, error: r.message ?? 'stop failed' };
  });
  handle('ports:service:logs', [z.string(), taskPortSchema], async (_e, taskId, port) => {
    const r = await getServiceRunner().logs(taskId, port);
    return r.ok
      ? { success: true as const }
      : { success: false as const, error: r.message ?? 'logs failed' };
  });
  handle('ports:service:startAll', [z.string()], async (_e, taskId) => {
    return { success: true as const, data: await getServiceRunner().startAll(taskId) };
  });
  handle('ports:service:stopAll', [z.string()], async (_e, taskId) => {
    return { success: true as const, data: await getServiceRunner().stopAll(taskId) };
  });
  handle('ports:service:status', [z.string()], (_e, taskId) => {
    return { success: true as const, data: getServiceRunner().status(taskId) };
  });
  handle('ports:service:releaseTab', [z.string(), z.string()], (_e, taskId, tabId) => {
    getServiceRunner().releaseTab(taskId, tabId);
    return { success: true as const };
  });
}
