import { agentContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';
import {
  readTaskScratchpad,
  unwatchTaskScratchpad,
  watchTaskScratchpad,
} from '@main/services/claude';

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
  implement(agentContract, {
    'agent:scratchpad': (_event, { taskId }) => readTaskScratchpad(knownTask(taskId).id),
  });
}
