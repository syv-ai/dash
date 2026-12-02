import { handle } from './handle';
import { z } from 'zod';
import { supervisorService, startSessionAttach, killPtyAwait } from '@main/services/session';
import { sessionPtyId } from '@shared/ptyIds';
import { TaskService } from '@main/services/tasks';

/**
 * Sessions under Claude Code's supervisor that Dash shows but does not own:
 * listing, attach/stop/remove, and "Adopt as task". Task-owned sessions go
 * through the pty:* handlers (their lifecycle follows the task).
 */
export function registerSessionIpc(): void {
  handle(
    'session:list',
    [z.looseObject({ refresh: z.boolean().optional() }).optional()],
    async (_event, args) => {
      const rows = args?.refresh
        ? await supervisorService.refresh('renderer')
        : supervisorService.getSessions();
      return { success: true, data: rows };
    },
  );

  handle(
    'session:attach',
    [
      z.looseObject({
        jobId: z.string(),
        cwd: z.string(),
        cols: z.number(),
        rows: z.number(),
        isDark: z.boolean().optional(),
      }),
    ],
    async (event, args) => {
      const result = await startSessionAttach({ ...args, sender: event.sender });
      return { success: true, data: result };
    },
  );

  handle('session:stop', [z.string()], async (_event, jobId) => {
    await killPtyAwait(sessionPtyId(jobId));
    await supervisorService.stop(jobId);
    return { success: true };
  });

  handle('session:remove', [z.string()], async (_event, jobId) => {
    await killPtyAwait(sessionPtyId(jobId));
    await supervisorService.stop(jobId).catch(() => {});
    await supervisorService.remove(jobId);
    return { success: true };
  });

  handle(
    'session:adopt',
    [z.looseObject({ projectId: z.string(), jobId: z.string() })],
    async (_event, args) => {
      return { success: true, data: await TaskService.adopt(args.projectId, args.jobId) };
    },
  );
}
