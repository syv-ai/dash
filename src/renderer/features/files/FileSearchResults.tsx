import * as React from 'react';
import { useMemo, useState } from 'react';
import { matchRange, type FileSearchResult, type TextRange } from '@renderer/lib';
import { Highlight, LIST_ROW_PX } from '@renderer/ui/components';
import { SearchNote, Tree, TreeHeading, TreeRow, type SearchFailure } from '@renderer/ui/blocks';
import { useCursorHandlers } from '@renderer/state/keyboard';
import type { OpenOptions } from './openOptions';
import { treeColumns, type FileBadges, type ItemRow, type TreeRow as FileTreeRow } from './model';
import { FILE_ROW, TreeItem, TreeNote } from './TreeItem';
import { rowActHandlers, type RowAct } from './rowAct';
import {
  fileSearchRows,
  searchRowNode,
  type ContentRows,
  type FileSearchRow,
  type SearchEntry,
} from './searchRows';

export type FileHitRow = Extract<FileSearchRow, { kind: 'file' }>;

export interface FileSearchResultsProps {
  /** The paths that matched by name. */
  names: FileSearchResult;
  /** How each path stands in the tree it was found in. */
  entryOf: (path: string) => SearchEntry;
  /** The lines that matched, or why there are none to show. */
  content?: ContentRows;
  /** The content search failed: said where its lines would be. */
  failed?: SearchFailure | null;
  cwd: string;
  /** The file the editor shows: its row reads as current. */
  selectedPath: string | null;
  /** Open a name hit as its row in the tree would (a click previews, Enter keeps it and goes in). */
  onOpen: (row: FileHitRow, opts?: OpenOptions) => void;
  /** Open a file at a matching line, the match selected. */
  onOpenMatch: (path: string, range: TextRange, opts?: OpenOptions) => void;
  canOpenToSide: boolean;
  badges?: ReadonlyMap<string, FileBadges>;
  onOpenComment?: (path: string, commentId: string) => void;
  /** A name hit's hover actions, as the tree's; absent: copy its path. */
  actions?: (row: ItemRow) => React.ReactNode;
  rowAct?: RowAct;
}

const estimate = (row: FileSearchRow | undefined) =>
  row?.kind === 'section' ? 28 : LIST_ROW_PX[FILE_ROW];

/** The rows the tree's own helpers read: the name hits and their heading. */
const treeRows = (rows: readonly FileSearchRow[]): FileTreeRow[] =>
  rows.filter(
    (r): r is Extract<FileSearchRow, { kind: 'file' | 'section' }> =>
      r.kind === 'file' || r.kind === 'section',
  );

/**
 * What a file search found, in the tree's look and keys: the name hits as
 * the tree's own rows (changed tint, badges, hover actions, menu), each named
 * by its matched letters with its folder after it; then each file whose text
 * matched, folding over its lines.
 */
export function FileSearchResults({
  names,
  entryOf,
  content = null,
  failed = null,
  cwd,
  selectedPath,
  onOpen,
  onOpenMatch,
  canOpenToSide,
  badges,
  onOpenComment,
  actions,
  rowAct,
}: FileSearchResultsProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const rows = useMemo(
    () => fileSearchRows(names, entryOf, content, closed),
    [names, entryOf, content, closed],
  );
  const named = useMemo(() => treeRows(rows), [rows]);
  const cols = useMemo(() => treeColumns(named, badges), [named, badges]);
  const actRef = useCursorHandlers(rowActHandlers(named, rowAct));
  const toggle = (path: string) =>
    setClosed((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const show = (row: FileSearchRow, opts: OpenOptions) => {
    if (row.kind === 'file') onOpen(row, opts);
    else if (row.kind === 'line') onOpenMatch(row.path, matchRange(row.match), opts);
  };

  if (rows.length === 0) return <SearchNote failed={failed} empty="No files match" />;
  return (
    <>
      <Tree
        rows={rows}
        nodeOf={searchRowNode}
        className="min-h-0 flex-1"
        aria-label="Search results"
        isSelected={(row) => row.kind === 'file' && row.file.path === selectedPath}
        onToggle={(row) => row.kind === 'textFile' && toggle(row.path)}
        onShowRow={(row) => show(row, { preview: true, toggle: true })}
        onOpenRow={(row) => show(row, { focus: true })}
        rootRef={actRef}
        estimateSize={estimate}
        renderRow={(row, ctx) => {
          switch (row.kind) {
            case 'section':
              return <TreeHeading>{row.label}</TreeHeading>;
            case 'note':
              return <TreeNote row={row} />;
            case 'textFile':
              return (
                <TreeRow
                  ctx={ctx}
                  size={FILE_ROW}
                  tooltip={row.path}
                  className="cursor-pointer"
                  onActivate={() => toggle(row.path)}
                  trailing={<span className="tabular-nums">{row.lines}</span>}
                >
                  <PathLabel path={row.path} indices={[]} />
                </TreeRow>
              );
            case 'line':
              return (
                <TreeRow
                  ctx={ctx}
                  size={FILE_ROW}
                  className="cursor-pointer"
                  onActivate={(e) =>
                    onOpenMatch(row.path, matchRange(row.match), {
                      toSide: e.altKey,
                      preview: true,
                    })
                  }
                  onDoubleClick={() => onOpenMatch(row.path, matchRange(row.match))}
                  leading={<span className="type-caption tabular-nums">{row.match.line}</span>}
                >
                  <span className="font-mono">
                    <Highlight
                      text={row.match.preview}
                      ranges={[{ start: row.match.start, end: row.match.end }]}
                    />
                  </span>
                </TreeRow>
              );
            case 'file':
              return (
                <TreeItem
                  row={row}
                  ctx={ctx}
                  cwd={cwd}
                  cols={cols}
                  quiet={false}
                  badges={badges?.get(row.file.path)}
                  actions={actions?.(row) ?? null}
                  canOpenToSide={canOpenToSide}
                  onActivate={(opts) => onOpen(row, opts)}
                  onOpenComment={onOpenComment}
                  label={<PathLabel path={row.file.path} indices={row.indices} />}
                />
              );
          }
        }}
      />
      <SearchNote failed={failed} empty={false} />
    </>
  );
}

/** A path as a hit names it: its name, then its folder quieter, the matched letters marked. */
function PathLabel({ path, indices }: { path: string; indices: readonly number[] }) {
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
