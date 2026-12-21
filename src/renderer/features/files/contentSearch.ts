/**
 * A folder's file contents searched in main as the person types. A newer
 * search of the folder replaces the one still running there (main answers
 * it `SUPERSEDED`).
 */
import { useMemo } from 'react';
import type { FileContentSearch } from '@shared/search';
import {
  createResource,
  problemOf,
  request,
  useSearch,
  type SearchState,
} from '@renderer/platform';
import type { SearchFailure } from '@renderer/ui/blocks';
import { refineContent } from './searchRows';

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

/** `cwd`'s files changed (an edit, a save, a file come or gone): its searches read again. */
export function folderContentChanged(cwd: string): void {
  fileContentSearch.invalidate((key) => key.cwd === cwd);
}

/** The content search for `query` in `cwd` while `enabled`. */
export function useFileContentSearch(
  cwd: string,
  query: string,
  { enabled, paths }: { enabled: boolean; paths?: readonly string[] },
): SearchState<FileContentSearch> {
  return useTypedContent(
    useSearch(fileContentSearch, query, (q) => (enabled ? { cwd, query: q, paths } : null)),
    query,
  );
}

/**
 * A content search's state with its answer always the typed query's: an
 * earlier query's, kept while the next runs, refined to it (`refineContent`).
 */
export function useTypedContent(
  state: SearchState<FileContentSearch>,
  query: string,
): SearchState<FileContentSearch> {
  return useMemo(
    () =>
      state.placeholder && state.data
        ? { ...state, data: refineContent(state.data, query) }
        : state,
    [state, query],
  );
}

/** Why a content search failed, as its list says it; null while it hasn't. */
export function contentSearchFailure(state: SearchState<FileContentSearch>): SearchFailure | null {
  return state.error === undefined ? null : { what: 'file contents', ...problemOf(state.error) };
}
