import { createResource, ipc, type Resource } from '@renderer/platform';

/** A task, as of its session's state: each state it moves to reads again. */
export interface LastActiveKey {
  taskId: string;
  activity: string | null;
}

/**
 * When the task's conversation last changed (epoch ms), null when main
 * doesn't know. Keyed by the session's state too, and never fresh: each
 * state the session moves to reads it again.
 */
export const taskLastActive: Resource<LastActiveKey, number | null> = createResource({
  name: 'taskLastActive',
  key: ({ taskId, activity }) => `${taskId}\0${activity ?? ''}`,
  staleMs: 0,
  fetch: async ({ taskId }) => {
    const r = await ipc().getTaskLastActive(taskId);
    return r.success ? (r.data ?? null) : null;
  },
});
