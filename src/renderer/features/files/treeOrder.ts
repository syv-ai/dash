/*
 * The order every file tree displays its paths in: depth first, a folder's
 * subfolders (by name, `localeCompare`) ahead of its files (by code unit, so
 * `README.md` comes before `package.json`). Anything that walks the files
 * "in order" (Files' first change, next unviewed, next thread) uses it.
 */

/** How a tree orders sibling folders by name. */
export const folderOrder = (a: string, b: string): number => a.localeCompare(b);

/** Paths in tree display order, folders unfolded. */
export function treeOrder(a: string, b: string): number {
  const pa = a.split('/');
  const pb = b.split('/');
  for (let i = 0; ; i++) {
    const fileA = i === pa.length - 1;
    const fileB = i === pb.length - 1;
    if (fileA !== fileB) return fileA ? 1 : -1;
    if (fileA) return a < b ? -1 : a > b ? 1 : 0;
    if (pa[i] !== pb[i]) return folderOrder(pa[i]!, pb[i]!);
  }
}

/** A place in the files: a line of a file, and what is there. */
export interface NavStop {
  path: string;
  line: number;
  id: string;
}

/** Places in tree order: by file, then line. */
export const placeOrder = (a: Omit<NavStop, 'id'>, b: Omit<NavStop, 'id'>): number =>
  treeOrder(a.path, b.path) || a.line - b.line;

/**
 * The stop after (`dir` 1) or before (-1) the cursor at `at`, of `stops` in
 * `placeOrder`: on in the same file, then across files, wrapping round. Null
 * when there are none.
 */
export function nextStop<S extends NavStop>(
  stops: readonly S[],
  at: Omit<NavStop, 'id'>,
  dir: 1 | -1,
): S | null {
  if (stops.length === 0) return null;
  if (dir === 1) return stops.find((s) => placeOrder(s, at) > 0) ?? stops[0]!;
  return [...stops].reverse().find((s) => placeOrder(s, at) < 0) ?? stops[stops.length - 1]!;
}
