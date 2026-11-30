/**
 * The files feature's main-side state: the working-tree watch behind the
 * all-files tree (and the editor's disk-backed views), ref-counted per folder
 * across everything that shows it, and the version that moves on each change
 * main reports (`editor:treeChanged`), which a listing keys on to reload.
 */
import { create } from 'zustand';
import { bus, createWatch, ipc, useWatch, type StoreModule } from '@renderer/platform';

export const treeWatch = createWatch<string>({
  key: (cwd) => cwd,
  start: async (cwd) => {
    await ipc().watchHold({ kind: 'tree', cwd });
    return () =>
      void ipc()
        .watchRelease({ kind: 'tree', cwd })
        .catch(() => {});
  },
});

const useVersions = create<{ byCwd: Readonly<Record<string, number>> }>(() => ({ byCwd: {} }));

/**
 * `cwd`'s version now, as `useTreeVersion` reads it.
 * @internal Test seam: store.version.test.ts reads the versions a tree change moves.
 */
export const treeVersion = (cwd: string): number => useVersions.getState().byCwd[cwd] ?? 0;

/**
 * A count that moves each time a file or folder under `cwd` comes, goes or is
 * renamed, while `enabled` holds main's watch on it: a listing keyed on it
 * reloads. Git's own signals miss untracked and ignored files, which the
 * all-files tree shows too.
 */
export function useTreeVersion(cwd: string, enabled: boolean): number {
  useWatch(treeWatch, enabled && cwd ? cwd : null);
  return useVersions((s) => s.byCwd[cwd] ?? 0);
}

export const filesModule: StoreModule = {
  name: 'files',
  after: ['projects'],
  init({ add }) {
    add(
      bus.on('editor:treeChanged', ({ cwd }) =>
        useVersions.setState(({ byCwd }) => ({
          byCwd: { ...byCwd, [cwd]: (byCwd[cwd] ?? 0) + 1 },
        })),
      ),
    );
  },
};
