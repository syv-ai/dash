/**
 * A folder's file contents searched in main as the person types: the query
 * once it has held still, from `SEARCH_MIN_CHARS`, each answer kept under its
 * query so typing back shows it at once. A newer search of the folder
 * replaces the one still running there (main answers it `SUPERSEDED`).
 */
import { SEARCH_MIN_CHARS, type FileContentSearch } from '@shared/search';
import { createResource, request, useResource, useSettled } from '@renderer/platform';

/** How long the query holds still before main is asked. */
export const SEARCH_SETTLE_MS = 200;

export interface FileContentKey {
  cwd: string;
  query: string;
  /** Only these files (relative to `cwd`); absent: all of them. */
  paths?: readonly string[];
}

export const fileContentSearch = createResource<FileContentKey, FileContentSearch>({
  name: 'fileContentSearch',
  key: ({ cwd, query, paths }) => [cwd, query, ...(paths ?? ['*'])].join('\0'),
  fetch: ({ cwd, query, paths }) =>
    request('editor:searchFiles', { cwd, query, paths: paths && [...paths] }),
  // Files change under a search without a signal for each: a search asked again reads again.
  staleMs: 0,
});

/** What a view shows of a content search: its answer (the last query's while the next runs), and whether one runs. */
export interface ContentSearchState {
  data: FileContentSearch | undefined;
  busy: boolean;
}

/** The content search for `query` in `cwd` while `enabled`; nothing under two characters. */
export function useFileContentSearch(
  cwd: string,
  query: string,
  { enabled, paths }: { enabled: boolean; paths?: readonly string[] },
): ContentSearchState {
  const typed = query.trim();
  const settled = useSettled(typed, SEARCH_SETTLE_MS);
  const asks = enabled && settled.length >= SEARCH_MIN_CHARS;
  const read = useResource(fileContentSearch, asks ? { cwd, query: settled, paths } : null, {
    keepPrevious: true,
  });
  const waiting = enabled && typed.length >= SEARCH_MIN_CHARS && settled !== typed;
  return {
    data: asks ? read.data : undefined,
    busy: waiting || (asks && (read.status === 'loading' || read.placeholder)),
  };
}
