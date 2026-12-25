/**
 * A project's memory as a resource keyed by its path, read again each time
 * its folder changes on disk (main watches every project's: `memory:changed`):
 * an edit saved in the editor, a memory Claude writes, one made or deleted
 * from the Agent tab. Beside it, each project's "new memories" badge.
 */
import { create } from 'zustand';
import { errorText } from '@renderer/lib';
import { caught } from '@shared/caught';
import type { ProjectMemory } from '@shared/memory';
import {
  bus,
  createResource,
  createWatch,
  request,
  type StoreModule,
  useResource,
  useWatch,
  track,
} from '@renderer/platform';

interface MemoryBadges {
  /** Memories written since each project's memory last showed (the Agent tab), by project id. */
  newCounts: Record<string, number>;
  /** While a project's memory shows, when it was last seen before this look
   *  (null: never), by project id: what is newer stays marked till the next look. */
  seenBefore: Record<string, number | null>;
  /** The project's memory showed: clear its badge, here and in the DB. Resolves
   *  with when it was last seen before; null when that isn't known. */
  markSeen: (projectId: string) => Promise<number | null>;
}

/** The "new memories" badges; main counts them (it watches every project's memory folder). */
export const useMemoryBadges = create<MemoryBadges>((set) => ({
  newCounts: {},
  seenBefore: {},
  markSeen: async (projectId) => {
    set((s) => ({ newCounts: { ...s.newCounts, [projectId]: 0 } }));
    try {
      return (await request('memory:markSeen', { projectId })).seenBefore;
    } catch (err) {
      caught('memory.markSeen', err, 'the project was not marked seen');
      return null;
    }
  },
}));

/** @internal Test seam: the store's tests run without React; components read it through `useProjectMemory`. */
export const projectMemory = createResource<string, ProjectMemory>({
  name: 'memory.project',
  key: (projectPath) => projectPath,
  fetch: (projectPath) => request('memory:get', { projectPath }),
});

/**
 * Load a project's memory while mounted. `keepPrevious` off: another
 * project's memories are never shown (or deleted) under this one.
 */
export function useProjectMemory(
  /** Null: none read (the pane isn't showing). */
  projectPath: string | null,
): { memory: ProjectMemory | null; error: string | null } {
  const state = useResource(projectMemory, projectPath);
  const error = state.status === 'error' ? errorText(state.error) : null;
  return { memory: state.data ?? null, error };
}

/** A project's memory on show, by id and path, and where (`useMemoryShown`). */
export interface MemoryShown {
  projectId: string;
  projectPath: string;
  /** A task's Agent tab, or the project's page. */
  surface: 'task' | 'project';
}

/**
 * Shown, a project's memories are seen: its "new" badge clears as the pane
 * shows them and again on each new read while it does. What was new at the
 * look stays marked (`seenBefore`) until the pane goes.
 * @internal Test seam: the store's tests run without React; components hold it through `useMemoryShown`.
 */
export const memorySeen = createWatch<MemoryShown>({
  key: ({ projectId, projectPath, surface }) => `${projectId}\0${projectPath}\0${surface}`,
  start: ({ projectId, projectPath, surface }) => {
    track('memory_opened', { surface });
    const mark = () => useMemoryBadges.getState().markSeen(projectId);
    const setSeenBefore = (at: number | null) =>
      useMemoryBadges.setState((s) => ({ seenBefore: { ...s.seenBefore, [projectId]: at } }));
    let shown = true;
    void mark().then((at) => {
      if (shown) setSeenBefore(at);
    });
    const unwatch = projectMemory.watch((path, state, before) => {
      if (path === projectPath && state.data !== before.data) void mark();
    });
    return () => {
      shown = false;
      unwatch();
      setSeenBefore(null);
    };
  },
});

/** Mark a project's memories seen while mounted, as they are read. Returns when they were last seen before (`isNewMemory`). */
export function useMemoryShown(shown: MemoryShown): number | null {
  useWatch(memorySeen, shown);
  return useMemoryBadges((s) => s.seenBefore[shown.projectId] ?? null);
}

export const memoryModule: StoreModule = {
  name: 'memory',
  after: ['projects'],
  init({ add }) {
    // A project whose memory has not loaded yet reads too: its folder is not known.
    add(
      bus.on('memory:changed', ({ dir }) =>
        projectMemory.invalidate((path) => {
          const loaded = projectMemory.get(path).data;
          return loaded === undefined || loaded.dir === dir;
        }),
      ),
    );
    add(
      bus.on('memory:newCount', ({ projectId, count }) =>
        useMemoryBadges.setState((s) => ({ newCounts: { ...s.newCounts, [projectId]: count } })),
      ),
    );
    void (async () => {
      try {
        useMemoryBadges.setState({ newCounts: await request('memory:newCounts') });
      } catch (err) {
        caught('memory.newCounts', err, 'the new memories were not counted');
      }
    })();
  },
};
