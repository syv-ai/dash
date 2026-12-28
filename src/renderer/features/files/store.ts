/**
 * The files feature's main-side state: the working-tree watch behind the
 * all-files tree (and the editor's disk-backed views), ref-counted per folder
 * across everything that shows it, and the version that moves on each change
 * main reports (`editor:treeChanged`). The files feature's one listener on
 * that event: a listing keyed on the version reloads, and a store follows it
 * with `onTreeChanged`.
 */
import { create } from 'zustand';
import { caught } from '@shared/caught';
import {
  bus,
  createWatch,
  ipc,
  request,
  useWatch,
  type StoreModule,
  type Unsubscribe,
} from '@renderer/platform';
import { folderContentChanged } from './contentSearch';
import { repoListing } from './repoListing';

export const treeWatch = createWatch<string>({
  key: (cwd) => cwd,
  start: async (cwd) => {
    await request('watch:hold', { kind: 'tree', cwd });
    return () =>
      void ipc()
        .invoke('watch:release', { kind: 'tree', cwd })
        .catch((err: unknown) => caught('filesStore.release', err));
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
  useTreeWatch(cwd, enabled);
  return useVersions((s) => s.byCwd[cwd] ?? 0);
}

/** Hold main's watch on `cwd` while `enabled`, for a store that follows it
 *  with `onTreeChanged` rather than keying a read on the version. */
export function useTreeWatch(cwd: string, enabled: boolean): void {
  useWatch(treeWatch, enabled && cwd ? cwd : null);
}

/** Hear each folder whose files came, went or were renamed, while someone
 *  holds its watch. */
export function onTreeChanged(listener: (cwd: string) => void): Unsubscribe {
  return useVersions.subscribe(({ byCwd }, prev) => {
    for (const cwd of Object.keys(byCwd)) if (byCwd[cwd] !== prev.byCwd[cwd]) listener(cwd);
  });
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
    // Files came or went: a folder's searches read again.
    add(onTreeChanged(folderContentChanged));
    add(
      onTreeChanged((cwd) => repoListing.invalidate((key) => key.cwd === cwd && key.hash === null)),
    );
  },
};
