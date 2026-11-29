/** `path` with the home folder shown as `~` (as a shell prints it). */
export function tildePath(path: string, home: string): string {
  const h = home.replace(/\/+$/, '');
  if (!h) return path;
  if (path === h) return '~';
  return path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}
