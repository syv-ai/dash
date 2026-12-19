import { agentContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';
import { scratchpadWatcher } from '@main/services/claude';
import { searchPlainFolder } from '@main/services/git';

/** The task session's scratchpad, watched while the page holds it. Release skips `admit`: a deleted task's watch must still close. */
export const scratchpadWatch: WatchTopicDef<'scratchpad'> = {
  key: ({ taskId }) => `scratchpad:${taskId}`,
  admit: ({ taskId }) => void knownTask(taskId),
  start: ({ taskId }) => {
    scratchpadWatcher.watch(taskId);
    return () => scratchpadWatcher.unwatch(taskId);
  },
};

/** The task sidebar's Agent tab: the task session's scratchpad. */
export function registerAgentIpc(): void {
  implement(agentContract, {
    'agent:scratchpad': (_event, { taskId }) => scratchpadWatcher.read(knownTask(taskId).id),
    'agent:searchScratchpad': async (_event, { taskId, query }) => {
      const dir = scratchpadWatcher.dirFor(knownTask(taskId).id);
      if (!dir) return { files: [], truncated: false };
      return searchPlainFolder(dir, query, `search:scratchpad:${taskId}`);
    },
  });
}
