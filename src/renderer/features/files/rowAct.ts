import { LIST_ACT, type CursorHandlers } from '@renderer/state/keyboard';
import type { ItemRow, TreeRow } from './model';

/** A row's ⌘↵ (`list.act`): Files' stage or unstage, review's viewed mark; null where it does nothing. */
export type RowAct = (row: ItemRow) => (() => void) | null;

/** Review mode's viewed marks on a tree's changed files. */
export interface ViewedColumn {
  paths: ReadonlySet<string>;
  onToggle: (path: string, viewed: boolean) => void;
}

/** What a file tree answers for the row under its pane's cursor: `list.act`, through `act`. */
export function rowActHandlers(rows: readonly TreeRow[], act: RowAct | undefined): CursorHandlers {
  return (cursor) => {
    // The cursor may be a control inside the row (its Stage button).
    const key = cursor.closest<HTMLElement>('[data-key]')?.dataset.key;
    const row = rows.find((r) => r.key === key);
    const run = row && (row.kind === 'file' || row.kind === 'folder') ? act?.(row) : null;
    return { [LIST_ACT]: run ?? undefined };
  };
}

/** Review's act: a changed file's viewed mark, on or off. */
export const viewedAct =
  (viewed: ViewedColumn): RowAct =>
  (row) => {
    if (row.kind !== 'file' || !row.file.change) return null;
    const { path } = row.file;
    return () => viewed.onToggle(path, !viewed.paths.has(path));
  };
