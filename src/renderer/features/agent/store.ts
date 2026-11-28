/**
 * The Agent tab's scratchpad: the task session's folder, as a resource keyed
 * by task, and main's watch on it, ref-counted per task while the tab shows
 * it. Main says when it changed (`agent:scratchpadChanged`: its files, or a
 * new session's folder) and the listing loads again; once the watch is up it
 * loads again too, for a change made before main was watching.
 */
import type { TaskScratchpad } from '@shared/agent';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  useResource,
  useWatch,
  type StoreModule,
} from '@renderer/platform';

/** Null when the task has had no session (or main could not say). */
export const scratchpad = createResource<string, TaskScratchpad | null>({
  name: 'agent.scratchpad',
  key: (taskId) => taskId,
  fetch: async (taskId) => {
    const res = await ipc().agentScratchpad({ taskId });
    return res.success ? (res.data ?? null) : null;
  },
});

export const scratchpadWatch = createWatch<string>({
  key: (taskId) => taskId,
  start: async (taskId) => {
    await ipc().agentWatchScratchpad({ taskId });
    scratchpad.invalidate(taskId);
    return () =>
      void ipc()
        .agentUnwatchScratchpad({ taskId })
        .catch(() => {});
  },
});

/**
 * The task's scratchpad while mounted: undefined until the first read lands
 * (never another task's: `keepPrevious` off, a switch shows nothing rather
 * than the last task's files), null when the task has had no session.
 */
export function useTaskScratchpad(taskId: string): TaskScratchpad | null | undefined {
  useWatch(scratchpadWatch, taskId);
  return useResource(scratchpad, taskId).data;
}

export const agentModule: StoreModule = {
  name: 'agent',
  after: ['projects'],
  init({ add }) {
    add(bus.on('agent:scratchpadChanged', ({ taskId }) => scratchpad.invalidate(taskId)));
  },
};
