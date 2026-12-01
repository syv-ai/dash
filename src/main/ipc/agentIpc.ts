import { handle } from './handle';
import { z } from 'zod';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';
import {
  readTaskScratchpad,
  unwatchTaskScratchpad,
  watchTaskScratchpad,
} from '@main/services/claude';

const taskArgsSchema = z.object({ taskId: z.string().min(1) });

/** The task session's scratchpad, watched while the page holds it. Release skips `admit`: a deleted task's watch must still close. */
export const scratchpadWatch: WatchTopicDef<'scratchpad'> = {
  key: ({ taskId }) => `scratchpad:${taskId}`,
  admit: ({ taskId }) => void knownTask(taskId),
  start: ({ taskId }) => {
    watchTaskScratchpad(taskId);
    return () => unwatchTaskScratchpad(taskId);
  },
};

/** The task sidebar's Agent tab: the task session's scratchpad. */
export function registerAgentIpc(): void {
  handle('agent:scratchpad', [taskArgsSchema], async (_event, { taskId }) => ({
    success: true,
    data: await readTaskScratchpad(knownTask(taskId).id),
  }));
}
