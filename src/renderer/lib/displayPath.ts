import { pathIn } from '@shared/paths';

/** `path` with the home folder shown as `~` (as a shell prints it). */
export function tildePath(path: string, home: string): string {
  const rel = home ? pathIn(home, path) : null;
  if (rel === null) return path;
  return rel ? `~/${rel}` : '~';
}
