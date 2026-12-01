import { isRootPath, pathIn } from '@shared/paths';

/** `path` with the home folder shown as `~` (as a shell prints it). */
export function tildePath(path: string, home: string): string {
  // A root home would make every path `~/…`.
  const rel = home && !isRootPath(home) ? pathIn(home, path) : null;
  if (rel === null) return path;
  return rel ? `~/${rel}` : '~';
}
