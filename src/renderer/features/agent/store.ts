/**
 * The Agent tab's scratchpad: the task session's folder, as a resource keyed
 * by task, and main's watch on it, ref-counted per task while the tab shows
 * it. Main says when it changed (`agent:scratchpadChanged`: its files, or a
 * new session's folder) and the listing loads again; once the watch is up it
 * loads again too, for a change made before main was watching.
 */
import { caught } from '@shared/caught';
import type { TaskScratchpad } from '@shared/agent';
import type { FileContentSearch } from '@shared/search';
import { useTypedContent } from '@renderer/features/files';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  problemOf,
  request,
  useResource,
  useSearch,
  useWatch,
  type SearchState,
  type StoreModule,
} from '@renderer/platform';

/** Null when the task has had no session. */
export const scratchpad = createResource<string, TaskScratchpad | null>({
  name: 'agent.scratchpad',
  key: (taskId) => taskId,
  fetch: (taskId) => request('agent:scratchpad', { taskId }),
});

export const scratchpadWatch = createWatch<string>({
  key: (taskId) => taskId,
  start: async (taskId) => {
    // A refused hold fails the start, so the watch reports it and the next holder tries again.
    await request('watch:hold', { kind: 'scratchpad', taskId });
    scratchpad.invalidate(taskId);
    return () =>
      void ipc()
        .invoke('watch:release', { kind: 'scratchpad', taskId })
        .catch((err: unknown) => caught('agentStore.release', err));
  },
});

/**
 * The task's scratchpad while mounted: undefined until the first read lands
 * (never another task's: `keepPrevious` off), null with no session yet; with
 * why the last read failed, if it did.
 */
export function useTaskScratchpad(taskId: string): {
  scratchpad: TaskScratchpad | null | undefined;
  error: string | null;
} {
  useWatch(scratchpadWatch, taskId);
  const state = useResource(scratchpad, taskId);
  return {
    scratchpad: state.data,
    error: state.status === 'error' ? problemOf(state.error).message : null,
  };
}

/** The lines of a task's scratchpad files holding a query, searched in main. */
export const scratchpadSearch = createResource<
  { taskId: string; query: string },
  FileContentSearch
>({
  name: 'agent.scratchpadSearch',
  key: ({ taskId, query }) => `${taskId}\0${query}`,
  fetch: (key) => request('agent:searchScratchpad', key),
});

/** The scratchpad's content search for `query` while `enabled`. */
export function useScratchpadSearch(
  taskId: string,
  query: string,
  enabled: boolean,
): SearchState<FileContentSearch> {
  return useTypedContent(
    useSearch(scratchpadSearch, query, (q) => (enabled ? { taskId, query: q } : null)),
    query,
  );
}

export const agentModule: StoreModule = {
  name: 'agent',
  after: ['projects'],
  init({ add }) {
    add(
      bus.on('agent:scratchpadChanged', ({ taskId }) => {
        scratchpad.invalidate(taskId);
        scratchpadSearch.invalidate((key) => key.taskId === taskId);
      }),
    );
  },
};
