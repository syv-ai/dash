import { create } from 'zustand';
import { storage, type StorageKey } from '@renderer/platform';

/*
 * The remembered fold of the editor's list column, one flag for every
 * editor: set from the toggle at the start of the editor's tab strip, and by
 * dragging the column shut (`useTreePanel`). Beside it, where the column
 * rests now: a split too narrow for it puts it on its rail too, which is
 * nobody's choice and so never the remembered fold.
 */

/** The list column is folded away ('1'), in every workspace. The key keeps
 *  its first name, so a fold stored by an earlier build still reads. */
const LIST_FOLDED: StorageKey<boolean> = {
  name: 'dash:editor-tree-collapsed',
  decode: (raw) => raw === '1',
  encode: (folded) => (folded ? '1' : '0'),
};

interface ListFoldState {
  /** The fold asked for, and remembered (every workspace's). */
  listFolded: boolean;
  /** The column is on its rail, folded or squeezed there: what a control that
   *  shows or hides it goes by. Never stored. */
  listRailed: boolean;
  /** Ask for the column folded or open: it moves there, and it is remembered. */
  setListFolded(folded: boolean): void;
  /** Where the column's panel says it rests. */
  setListRailed(railed: boolean): void;
}

/** The remembered fold of the editor's list column. */
export const useListFold = create<ListFoldState>((set, get) => ({
  // The stored fold comes in with `restoreListFolded`, not on import.
  listFolded: false,
  listRailed: false,
  setListFolded: (folded) => {
    const remembered = get().listFolded;
    set({ listFolded: folded, listRailed: folded });
    if (remembered !== folded) storage.set(LIST_FOLDED, folded);
  },
  setListRailed: (railed) => {
    if (get().listRailed !== railed) set({ listRailed: railed });
  },
}));

/** Bring back the stored fold of the editor's list column (the editor module's init). */
export function restoreListFolded(): void {
  const folded = storage.get(LIST_FOLDED);
  useListFold.setState({ listFolded: folded, listRailed: folded });
}
