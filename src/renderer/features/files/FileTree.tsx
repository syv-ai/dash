import * as React from 'react';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useWatch } from '@renderer/platform';
import { LIST_ROW_PX } from '@renderer/ui/components';
import { Tree, TreeHeading } from '@renderer/ui/blocks';
import type { Reveal } from '@renderer/ui/hooks';
import type { OpenOptions } from './openOptions';
import {
  flattenTree,
  isSelected,
  openKey,
  revealKeys,
  standsFor,
  treeColumns,
  treeNode,
  type FileBadges,
  type ItemRow,
  type TreeRow,
  type TreeSection,
  type TreeSelection,
} from './model';
import { FILE_ROW, TreeItem, TreeNote } from './TreeItem';
import { createDirListings, openFolderReads } from './dirListings';
import { rowActHandlers, type RowAct } from './rowAct';
import { useCursorHandlers } from '@renderer/state/keyboard';

export type FileRow = Extract<TreeRow, { kind: 'file' }>;

export interface FileTreeProps {
  /** The trees it lists, one after another: one for all files, Staged and
   *  Unstaged for Files' changes (each headed by its `label`). */
  sections: readonly TreeSection[];
  /** The folder the paths are in: for the menus, and lazy folders' reads. */
  cwd: string;
  /** Moves when the disk changed under `cwd`: lazy folders read again. */
  listingVersion?: number;
  /** The row that reads as current (the editor's file). */
  selected: TreeSelection | null;
  /** Open a file: a click previews it (`preview`), ⌥-click opens it beside
   *  (`toSide`); a double-click or the menu's Open keeps it (no options). */
  onOpenFile: (row: FileRow, opts?: OpenOptions) => void;
  /** The menu offers "Open in new pane". */
  canOpenToSide: boolean;
  badges?: ReadonlyMap<string, FileBadges>;
  /** Open one of a file's notes in the editor: its badge opens the first.
   *  Absent: the badges only count. */
  onOpenComment?: (path: string, commentId: string) => void;
  /** Files named quietly (a PR's viewed ones). */
  quiet?: ReadonlySet<string>;
  /** A row's hover actions; null or absent: copy its relative path. */
  actions?: (row: ItemRow) => React.ReactNode;
  /** A row's ⌘↵ (`list.act`: Files' stage or unstage, review's viewed
   *  mark); null or absent: the command does nothing there. */
  rowAct?: RowAct;
  /** 8px above the first row, when nothing heads the tree. */
  gapAbove?: boolean;
  /** Unfold the tree down to `path` (a folder) and bring its row into view,
   *  once per `nonce`: a tab that turned out to name a folder asks for it. */
  expand?: { path: string; nonce: number } | null;
}

/** A file row's height; a section header's (`TreeHeading`). */
const estimate = (row: TreeRow | undefined) =>
  row?.kind === 'section' ? 28 : LIST_ROW_PX[FILE_ROW];

/**
 * The app's one file tree, on the shared `ui/Tree`. It owns which folders are
 * open and every row's look (`TreeItem`); trees differ only in what they pass.
 */
export function FileTree({
  sections,
  cwd,
  listingVersion = 0,
  selected,
  onOpenFile,
  canOpenToSide,
  badges,
  onOpenComment,
  quiet,
  actions,
  rowAct,
  gapAbove,
  expand = null,
}: FileTreeProps) {
  const [open, setOpen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  // Lazy folders read when they open, once per `cwd` and `listingVersion`
  // (a change reads the open ones again, showing what they held until then;
  // closed ones read when they next open). Held per cwd: a switch to another
  // checkout and back keeps what was read.
  const [dirs] = useState(() => createDirListings());
  const listings = useSyncExternalStore(dirs.subscribe, () => dirs.get(cwd));

  const rows = useMemo(
    () => flattenTree(sections, { open, listings, selected }),
    [sections, open, listings, selected],
  );
  const cols = useMemo(() => treeColumns(rows, badges), [rows, badges]);
  const actRef = useCursorHandlers(rowActHandlers(rows, rowAct));

  const toggle = useCallback((row: Extract<TreeRow, { kind: 'folder' }>) => {
    setOpen((m) => new Map(m).set(openKey(row.section, row.folder.path), !row.open));
  }, []);

  const openLazy = useMemo(
    () =>
      rows.flatMap((row) =>
        row.kind === 'folder' && row.open && row.folder.lazy ? [row.folder.path] : [],
      ),
    [rows],
  );
  useWatch(openFolderReads, { dirs, cwd, version: listingVersion, dirPaths: openLazy });

  // A tab that names a folder asked to show it: open it and the folders
  // holding it (as the request comes in, once per request, not as the
  // sections change), then bring its row into view, focused, once it is
  // there (inside a lazy folder, once that is read). Only where a section
  // can show it: a tree that can't (changed only) waits for no row, so it
  // never takes focus later. A null request cancels.
  const [asked, setAsked] = useState<{ expand: FileTreeProps['expand']; shows: boolean }>({
    expand: null,
    shows: false,
  });
  if (expand !== asked.expand) {
    const keys = expand ? revealKeys(sections, expand.path) : [];
    setAsked({ expand, shows: keys.length > 0 });
    if (keys.length > 0) {
      setOpen((m) => {
        const next = new Map(m);
        for (const key of keys) next.set(key, true);
        return next;
      });
    }
  }
  const reveal = useMemo<Reveal<TreeRow> | null>(
    () => (asked.expand && asked.shows ? { at: standsFor(asked.expand.path), focus: true } : null),
    [asked],
  );

  return (
    <Tree
      rows={rows}
      nodeOf={treeNode}
      reveal={reveal}
      className="min-h-0 flex-1"
      gapAbove={gapAbove}
      isSelected={(row) => isSelected(row, selected)}
      onToggle={(row) => row.kind === 'folder' && toggle(row)}
      // Space previews a file (and hides it again); Enter pins it and goes in.
      onShowRow={(row) => row.kind === 'file' && onOpenFile(row, { preview: true, toggle: true })}
      onOpenRow={(row) => row.kind === 'file' && onOpenFile(row, { focus: true })}
      rootRef={actRef}
      estimateSize={estimate}
      renderRow={(row, ctx) => {
        if (row.kind === 'section') return <TreeHeading>{row.label}</TreeHeading>;
        if (row.kind === 'note') return <TreeNote row={row} />;
        const path = row.kind === 'file' ? row.file.path : row.folder.path;
        return (
          <TreeItem
            row={row}
            ctx={ctx}
            cwd={cwd}
            cols={cols}
            quiet={row.kind === 'file' && !!quiet?.has(path)}
            badges={row.kind === 'file' ? badges?.get(path) : undefined}
            actions={actions?.(row) ?? null}
            canOpenToSide={canOpenToSide}
            onActivate={(opts) => (row.kind === 'file' ? onOpenFile(row, opts) : toggle(row))}
            onOpenComment={onOpenComment}
          />
        );
      }}
    />
  );
}
