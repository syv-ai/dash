import { create } from 'zustand';
import { storage, type StorageKey } from '@renderer/platform';

/*
 * The remembered fold of the editor's list column, one flag for every
 * editor: set from the toggle at the start of the editor's tab strip, and by
 * dragging the column shut (`useTreePanel`).
 */

/** The list column is folded away ('1'), in every workspace. The key keeps
 *  its first name, so a fold stored by an earlier build still reads. */
const LIST_FOLDED: StorageKey<boolean> = {
  name: 'dash:editor-tree-collapsed',
  decode: (raw) => raw === '1',
  encode: (folded) => (folded ? '1' : '0'),
};

interface ListFoldState {
  /** The editor's list column is folded to its rail (every workspace's). */
  listFolded: boolean;
  setListFolded(folded: boolean): void;
}

/** The remembered fold of the editor's list column. */
export const useListFold = create<ListFoldState>((set, get) => ({
  // The stored fold comes in with `restoreListFolded`, not on import.
  listFolded: false,
  setListFolded: (folded) => {
    if (get().listFolded === folded) return;
    set({ listFolded: folded });
    storage.set(LIST_FOLDED, folded);
  },
}));

/** Bring back the stored fold of the editor's list column (the editor module's init). */
export function restoreListFolded(): void {
  useListFold.setState({ listFolded: storage.get(LIST_FOLDED) });
}
