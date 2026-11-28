import { handle } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import { DatabaseService } from '@main/db';
import {
  readTaskScratchpad,
  unwatchTaskScratchpad,
  watchTaskScratchpad,
} from '@main/services/claude';

const taskArgsSchema = z.object({ taskId: z.string().min(1) });

/** The channels name a task, which must be one of Dash's; main resolves its folder. */
function knownTask(channel: string, taskId: string): string {
  if (!DatabaseService.getTask(taskId)) {
    throw new IpcError(`Invalid IPC arguments for ${channel}: no such task`, 'VALIDATION');
  }
  return taskId;
}

/** The task sidebar's Agent tab: the task session's scratchpad. */
export function registerAgentIpc(): void {
  handle('agent:scratchpad', [taskArgsSchema], async (_event, { taskId }) => ({
    success: true,
    data: await readTaskScratchpad(knownTask('agent:scratchpad', taskId)),
  }));

  handle('agent:watchScratchpad', [taskArgsSchema], (_event, { taskId }) => {
    watchTaskScratchpad(knownTask('agent:watchScratchpad', taskId));
    return { success: true, data: null };
  });

  // Not checked against the DB: a deleted task's watch must still close.
  handle('agent:unwatchScratchpad', [taskArgsSchema], (_event, { taskId }) => {
    unwatchTaskScratchpad(taskId);
    return { success: true, data: null };
  });
}
