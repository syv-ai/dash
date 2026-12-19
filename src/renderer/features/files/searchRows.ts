/*
 * A file search's results as one flat list of tree rows (`ui/Tree`): the
 * files whose path matched, each a root-level file row, under a "Files"
 * heading. Pure, so the order and keys are tested apart from the view.
 */
import type { FileSearchResult } from '@renderer/lib';
import type { TreeFile } from './model';

/** A path a search found, as the tree it stands in lists it. */
export interface SearchEntry {
  file: TreeFile;
  /** A gitignored folder the listing names as one entry: it opens in the tree, not the editor. */
  folder: boolean;
}

export type FileSearchRow =
  | { kind: 'section'; key: string; section: string; label: string }
  | {
      kind: 'file';
      key: string;
      section: string;
      depth: 0;
      file: TreeFile;
      folder: boolean;
      /** Where the query matched in `file.path`. */
      indices: readonly number[];
    };

const NAMES = 'names';

/** The rows for `names`, best first, each path's file from `entryOf`. */
export function fileSearchRows(
  names: FileSearchResult,
  entryOf: (path: string) => SearchEntry,
): FileSearchRow[] {
  if (names.hits.length === 0) return [];
  return [
    { kind: 'section', key: `${NAMES}:s`, section: NAMES, label: 'Files' },
    ...names.hits.map(({ path, indices }): FileSearchRow => {
      const { file, folder } = entryOf(path);
      return {
        kind: 'file',
        key: `${NAMES}:f:${path}`,
        section: NAMES,
        depth: 0,
        file,
        folder,
        indices,
      };
    }),
  ];
}
