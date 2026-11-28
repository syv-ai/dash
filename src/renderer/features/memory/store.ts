/**
 * A project's memory as a resource keyed by its path, read again each time
 * its folder changes on disk (main watches every project's: `memory:changed`):
 * an edit saved in the editor, a memory Claude writes, one made or deleted
 * from the Agent tab.
 */
import type { ProjectMemory } from '@shared/types';
import { bus, createResource, ipc, useResource, type StoreModule } from '@renderer/platform';

export const projectMemory = createResource<string, ProjectMemory>({
  name: 'memory.project',
  key: (projectPath) => projectPath,
  fetch: async (projectPath) => {
    const res = await ipc().memoryGet({ projectPath });
    if (!res.success || !res.data) throw new Error(res.error ?? 'Could not read memory');
    return res.data;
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
  const error =
    state.status === 'error'
      ? state.error instanceof Error
        ? state.error.message
        : String(state.error)
      : null;
  return { memory: state.data ?? null, error };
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
  },
};
