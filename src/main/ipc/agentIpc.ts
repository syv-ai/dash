import { handle } from './handle';
import { z } from 'zod';
import { IpcError } from './validate';
import type { WatchTopicDef } from './watchIpc';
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

/** The task session's scratchpad, watched while the page holds it. Release skips `admit`: a deleted task's watch must still close. */
export const scratchpadWatch: WatchTopicDef<'scratchpad'> = {
  key: ({ taskId }) => `scratchpad:${taskId}`,
  admit: ({ taskId }) => void knownTask('watch:hold', taskId),
  start: ({ taskId }) => {
    watchTaskScratchpad(taskId);
    return () => unwatchTaskScratchpad(taskId);
  },
};

/** The task sidebar's Agent tab: the task session's scratchpad. */
export function registerAgentIpc(): void {
  handle('agent:scratchpad', [taskArgsSchema], async (_event, { taskId }) => ({
    success: true,
    data: await readTaskScratchpad(knownTask('agent:scratchpad', taskId)),
  }));
}
