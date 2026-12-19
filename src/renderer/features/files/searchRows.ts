/*
 * A file search's results as one flat list of tree rows (`ui/Tree`): under
 * "Files", the files whose path matched, each a root-level file row; under
 * "In files", each file whose text matched, a branch open by default, with a
 * row per matching line. Pure, so the order, keys and counts are tested
 * apart from the view.
 */
import {
  describeHitCount,
  matchRanges,
  plural,
  type FileSearchResult,
  type TreeNode,
} from '@renderer/lib';
import type { FileContentMatch, FileContentSearch } from '@shared/search';
import type { TreeFile } from './model';

/** A path a search found, as the tree it stands in lists it. */
export interface SearchEntry {
  file: TreeFile;
  /** A folder the listing names as one entry: it opens in the tree, not the editor. */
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
    }
  | { kind: 'textFile'; key: string; path: string; lines: number; open: boolean }
  | { kind: 'line'; key: string; path: string; match: FileContentMatch }
  /** Why the list stops short, or what it leaves out. */
  | { kind: 'note'; key: string; section: string; depth: number; text: string; failed: false };

const NAMES = 'names';
const TEXT = 'text';

/** What the content section shows: main's answer, or a note in its place. */
export type ContentRows = { search: FileContentSearch } | { note: string } | null;

/**
 * The rows for `names`, best first, each path's file from `entryOf`, then
 * `content`'s files in main's order, their lines under them unless `closed`.
 */
export function fileSearchRows(
  names: FileSearchResult,
  entryOf: (path: string) => SearchEntry,
  content: ContentRows = null,
  closed: ReadonlySet<string> = new Set(),
): FileSearchRow[] {
  const rows: FileSearchRow[] = [];
  if (names.hits.length > 0) {
    rows.push({ kind: 'section', key: `${NAMES}:s`, section: NAMES, label: 'Files' });
    for (const { path, indices } of names.hits) {
      const { file, folder } = entryOf(path);
      rows.push({
        kind: 'file',
        key: `${NAMES}:f:${path}`,
        section: NAMES,
        depth: 0,
        file,
        folder,
        indices,
      });
    }
  }
  if (content === null) return rows;
  const note = (text: string) =>
    rows.push({ kind: 'note', key: `${TEXT}:n`, section: TEXT, depth: 0, text, failed: false });
  if ('note' in content) {
    note(content.note);
    return rows;
  }
  const { files, truncated } = content.search;
  if (files.length === 0) return rows;
  rows.push({ kind: 'section', key: `${TEXT}:s`, section: TEXT, label: 'In files' });
  for (const { path, matches } of files) {
    const open = !closed.has(path);
    rows.push({ kind: 'textFile', key: `${TEXT}:f:${path}`, path, lines: matches.length, open });
    if (!open) continue;
    for (const match of matches) {
      rows.push({ kind: 'line', key: `${TEXT}:l:${path}:${match.line}`, path, match });
    }
  }
  if (truncated) note('More matches not shown');
  return rows;
}

/** A search row as the keys see it: a file of matched lines is a branch over them. */
export function searchRowNode(row: FileSearchRow): TreeNode {
  switch (row.kind) {
    case 'section':
      return { key: row.key, depth: -1, focusable: false };
    case 'note':
      return { key: row.key, depth: 0, focusable: false };
    case 'file':
      return { key: row.key, depth: 0, focusable: true, label: row.file.name };
    case 'textFile':
      return { key: row.key, depth: 0, open: row.open, focusable: true, label: baseName(row.path) };
    case 'line':
      return { key: row.key, depth: 1, focusable: true };
  }
}

/** The count beside the box: "12 files", or with content "12 files · 40 lines". */
export function describeSearchCount(names: FileSearchResult, content?: FileContentSearch): string {
  const files = describeHitCount(names);
  if (!content) return files;
  const lines = content.files.reduce((n, f) => n + f.matches.length, 0);
  return `${files} · ${plural(lines, 'line')}`;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * An earlier query's answer refined to the typed one while its own runs: the
 * lines whose preview still holds it, marked again; a file with none left out.
 * A typed query that only grew from the earlier one loses nothing it would show.
 */
export function refineContent(search: FileContentSearch, query: string): FileContentSearch {
  const files = search.files.flatMap(({ path, matches }) => {
    const kept = matches.flatMap((m) => {
      const at = matchRanges(m.preview, query)[0];
      if (!at) return [];
      // The preview starts this far into its line (`column` is 1-based).
      const offset = m.column - 1 - m.start;
      return [{ ...m, column: offset + at.start + 1, start: at.start, end: at.end }];
    });
    return kept.length > 0 ? [{ path, matches: kept }] : [];
  });
  return { files, truncated: search.truncated };
}
