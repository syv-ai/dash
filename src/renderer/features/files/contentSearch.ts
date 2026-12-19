/**
 * A folder's file contents searched in main as the person types. A newer
 * search of the folder replaces the one still running there (main answers
 * it `SUPERSEDED`).
 */
import type { FileContentSearch } from '@shared/search';
import { createResource, request, useSearch, type SearchState } from '@renderer/platform';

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
  return useSearch(fileContentSearch, query, (q) => (enabled ? { cwd, query: q, paths } : null));
}
