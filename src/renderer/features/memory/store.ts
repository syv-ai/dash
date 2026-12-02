/**
 * A project's memory as a resource keyed by its path, read again each time
 * its folder changes on disk (main watches every project's: `memory:changed`):
 * an edit saved in the editor, a memory Claude writes, one made or deleted
 * from the Agent tab. Beside it, each project's "new memories" badge.
 */
import { create } from 'zustand';
import { errorText } from '@renderer/lib';
import type { ProjectMemory } from '@shared/types';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  unwrap,
  useResource,
  useWatch,
  type StoreModule,
} from '@renderer/platform';

interface MemoryBadges {
  /** Memories written since each project's memory last showed (the Agent tab), by project id. */
  newCounts: Record<string, number>;
  /** The project's memory showed: clear its badge, here and in the DB. */
  markSeen: (projectId: string) => Promise<void>;
}

/** The "new memories" badges; main counts them (it watches every project's memory folder). */
export const useMemoryBadges = create<MemoryBadges>((set) => ({
  newCounts: {},
  markSeen: async (projectId) => {
    set((s) => ({ newCounts: { ...s.newCounts, [projectId]: 0 } }));
    const resp = await ipc().memoryMarkSeen({ projectId });
    if (!resp.success) console.warn('[memoryMarkSeen] failed:', resp.error);
  },
}));

/** @internal Test seam: the store's tests run without React; components read it through `useProjectMemory`. */
export const projectMemory = createResource<string, ProjectMemory>({
  name: 'memory.project',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) => {
    return unwrap(await ipc().memoryGet({ projectPath }));
  },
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

/** A project's memory on show, by id and path (`useMemoryShown`). */
interface MemoryShown {
  projectId: string;
  projectPath: string;
}

/**
 * Shown, a project's memories are seen: its "new" badge clears as the pane
 * shows them and again on each new read while it does.
 * @internal Test seam: the store's tests run without React; components hold it through `useMemoryShown`.
 */
export const memorySeen = createWatch<MemoryShown>({
  key: ({ projectId, projectPath }) => `${projectId}\0${projectPath}`,
  start: ({ projectId, projectPath }) => {
    const mark = () => void useMemoryBadges.getState().markSeen(projectId);
    mark();
    return projectMemory.watch((path, state, before) => {
      if (path === projectPath && state.data !== before.data) mark();
    });
  },
});

/** Mark a project's memories seen while mounted, as they are read. */
export function useMemoryShown(projectId: string, projectPath: string): void {
  useWatch(memorySeen, { projectId, projectPath });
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
    void ipc()
      .memoryNewCounts()
      .then(
        (resp) => {
          if (resp.success && resp.data) useMemoryBadges.setState({ newCounts: resp.data });
        },
        (err: unknown) => console.warn('[memoryNewCounts] failed:', err),
      );
  },
};
