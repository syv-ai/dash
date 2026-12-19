import type { SearchEntry } from '@renderer/features/files';
import type { RepoListing } from '@shared/editor';
import type { FileChange } from '@shared/git';

/** What Files' search looks through: the paths its tree lists now, and how each is drawn. */
export interface FilesSearchSource {
  paths: string[];
  entryOf: (path: string) => SearchEntry;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * The paths the tree on show lists, so the search follows the "All files"
 * switch: the changes alone, or every file with the folders the listing
 * names as one entry (symlinked folders and, in the working tree, gitignored
 * ones), which match by name and are never searched inside.
 */
export function filesSearchSource({
  changes,
  all,
}: {
  /** The tree's changes, one per path. */
  changes: readonly FileChange[];
  /** Every file, for "All files"; absent: the changes alone. */
  all?: { paths: readonly string[]; dirs: readonly string[]; ignored: RepoListing };
}): FilesSearchSource {
  const changeOf = new Map(changes.map((c) => [c.path, c]));
  const ignored = new Set(all ? [...all.ignored.files, ...all.ignored.dirs] : []);
  const folders = new Set(all ? [...all.dirs, ...all.ignored.dirs] : []);
  const paths = all
    ? [...new Set([...all.paths, ...changes.map((c) => c.path), ...all.ignored.files, ...folders])]
    : changes.map((c) => c.path);
  return {
    paths,
    entryOf: (path) => ({
      file: {
        name: baseName(path),
        path,
        change: changeOf.get(path) ?? null,
        ignored: ignored.has(path),
      },
      folder: folders.has(path),
    }),
  };
}
