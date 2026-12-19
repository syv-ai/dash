import * as React from 'react';
import { useMemo } from 'react';
import { Highlight, LIST_ROW_PX } from '@renderer/ui/components';
import { Tree, TreeHeading } from '@renderer/ui/blocks';
import { useCursorHandlers } from '@renderer/state/keyboard';
import type { OpenOptions } from './openOptions';
import { treeColumns, treeNode, type FileBadges, type ItemRow } from './model';
import { FILE_ROW, TreeItem } from './TreeItem';
import { rowActHandlers, type RowAct } from './rowAct';
import type { FileSearchRow } from './searchRows';

export type FileHitRow = Extract<FileSearchRow, { kind: 'file' }>;

export interface FileSearchResultsProps {
  /** `fileSearchRows`' answer. */
  rows: readonly FileSearchRow[];
  cwd: string;
  /** The file the editor shows: its row reads as current. */
  selectedPath: string | null;
  /** Open a hit as its row in the tree would (a click previews, Enter keeps it and goes in). */
  onOpen: (row: FileHitRow, opts?: OpenOptions) => void;
  canOpenToSide: boolean;
  badges?: ReadonlyMap<string, FileBadges>;
  onOpenComment?: (path: string, commentId: string) => void;
  /** A row's hover actions, as the tree's; absent: copy its path. */
  actions?: (row: ItemRow) => React.ReactNode;
  rowAct?: RowAct;
}

const estimate = (row: FileSearchRow | undefined) =>
  row?.kind === 'section' ? 28 : LIST_ROW_PX[FILE_ROW];

/**
 * What a file search found, as the tree's own rows: the same look, changed
 * tint, badges, hover actions, menu and keys, each named by its matched
 * letters with its folder after it.
 */
export function FileSearchResults({
  rows,
  cwd,
  selectedPath,
  onOpen,
  canOpenToSide,
  badges,
  onOpenComment,
  actions,
  rowAct,
}: FileSearchResultsProps) {
  const cols = useMemo(() => treeColumns(rows, badges), [rows, badges]);
  const actRef = useCursorHandlers(rowActHandlers(rows, rowAct));
  if (rows.length === 0) {
    return <p className="type-caption px-3 py-2">No files match</p>;
  }
  return (
    <Tree
      rows={rows}
      nodeOf={treeNode}
      className="min-h-0 flex-1"
      aria-label="Search results"
      isSelected={(row) => row.kind === 'file' && row.file.path === selectedPath}
      onToggle={() => {}}
      onShowRow={(row) => row.kind === 'file' && onOpen(row, { preview: true, toggle: true })}
      onOpenRow={(row) => row.kind === 'file' && onOpen(row, { focus: true })}
      rootRef={actRef}
      estimateSize={estimate}
      renderRow={(row, ctx) => {
        if (row.kind === 'section') return <TreeHeading>{row.label}</TreeHeading>;
        const { path } = row.file;
        return (
          <TreeItem
            row={row}
            ctx={ctx}
            cwd={cwd}
            cols={cols}
            quiet={false}
            badges={badges?.get(path)}
            actions={actions?.(row) ?? null}
            canOpenToSide={canOpenToSide}
            onActivate={(opts) => onOpen(row, opts)}
            onOpenComment={onOpenComment}
            label={<HitLabel path={path} indices={row.indices} />}
          />
        );
      }}
    />
  );
}

/** A hit's name, its matched letters marked, then its folder, quieter. */
function HitLabel({ path, indices }: { path: string; indices: readonly number[] }) {
  const cut = path.lastIndexOf('/') + 1;
  return (
    <>
      <Highlight
        text={path.slice(cut)}
        indices={indices.filter((i) => i >= cut).map((i) => i - cut)}
      />
      {cut > 0 && (
        <span className="type-caption">
          {' '}
          <Highlight text={path.slice(0, cut - 1)} indices={indices.filter((i) => i < cut - 1)} />
        </span>
      )}
    </>
  );
}
