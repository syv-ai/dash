/**
 * Filesystem paths as main hands them to the renderer: absolute, with the
 * platform's separator. A path git names (repo-relative, always `/`) needs
 * none of this.
 */

import { trimEnd } from './trimChars';

/** A full path on any platform: `/…`, `C:\…` or `\\server\…`. */
export function isAbsolutePath(path: string): boolean {
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(path);
}

/** A Windows path: from a drive letter or a `\\server` share. */
function isWindowsPath(path: string): boolean {
  return /^(?:[A-Za-z]:|\\\\)/.test(path);
}

const WINDOWS_SEPARATORS = { any: /[\\/]/, leading: /^[\\/]/, chars: '\\/' };
const POSIX_SEPARATORS = { any: /\//, leading: /^\//, chars: '/' };

/** The separators `path` takes: either for a Windows path, only `/` for any
 *  other, a relative one included (a POSIX name may hold a `\`). */
const separators = (path: string) => (isWindowsPath(path) ? WINDOWS_SEPARATORS : POSIX_SEPARATORS);

/**
 * What follows `~` in a path from the home folder: '' for `~` itself, the
 * rest after `~/` (or, on Windows, `~\`); null for any other path.
 */
export function homeRelative(input: string, windows: boolean): string | null {
  if (input === '~') return '';
  return (windows ? /^~[\\/]/ : /^~\//).test(input) ? input.slice(2) : null;
}

/**
 * A path as Git Bash, MSYS and Cygwin print it on Windows, where a drive is a
 * folder of the root (`/c/x`), as Windows takes it (`C:/x`); any other as it is.
 */
export function fromMsysPath(path: string): string {
  const drive = /^\/([A-Za-z])(?=\/|$)/.exec(path)?.[1];
  return drive ? `${drive.toUpperCase()}:/${path.slice(3)}` : path;
}

/** The length of `path`'s root (`/`, `C:\`, `\\server\share`); 0 for a relative one. */
function rootLength(path: string): number {
  if (path.startsWith('\\\\')) {
    return /^\\\\[^\\/]+(?:[\\/][^\\/]+)?/.exec(path)?.[0].length ?? 2;
  }
  if (/^[A-Za-z]:[\\/]/.test(path)) return 3;
  return path.startsWith('/') ? 1 : 0;
}

/** `path` without its trailing separators; a root keeps its own. */
function trimmed(path: string): string {
  const root = rootLength(path);
  return path.slice(0, root) + trimEnd(path.slice(root), separators(path).chars);
}

/** `path`'s root and the names after it, by its separators. */
function parts(path: string): { root: string; names: string[] } {
  const t = trimmed(path);
  const n = rootLength(t);
  const sep = separators(t);
  // A share's root (`\\server\share`) ends before its separator; the others end with one.
  const rest = /[\\/]$/.test(t.slice(0, n)) ? t.slice(n) : t.slice(n).replace(sep.leading, '');
  return { root: t.slice(0, n).replace(/\\/g, '/'), names: rest ? rest.split(sep.any) : [] };
}

/**
 * `path` as a path inside the folder `root`, `/`-separated as git names it:
 * '' for `root` itself; null for a path outside it, either one relative, or a
 * `.`, `..` or empty name inside. Both must already be normalised (as main
 * hands them out). The separator, trailing ones and a Windows path's case
 * don't count (its filesystem ignores case); a path that names the file
 * another way (a symlink's target, another case on a Mac disk) is outside.
 */
export function pathIn(root: string, path: string): string | null {
  if (!isAbsolutePath(root) || !isAbsolutePath(path)) return null;
  const fold = isWindowsPath(root) || isWindowsPath(path);
  const same = (a: string, b: string) => (fold ? a.toLowerCase() === b.toLowerCase() : a === b);
  const r = parts(root);
  const p = parts(path);
  if (!same(r.root, p.root) || p.names.length < r.names.length) return null;
  if (!r.names.every((name, i) => same(name, p.names[i]!))) return null;
  const rest = p.names.slice(r.names.length);
  return rest.some((name) => name === '' || name === '.' || name === '..') ? null : rest.join('/');
}

/** Whether `path` is a root: `/`, `C:\` or `\\server\share`. */
export function isRootPath(path: string): boolean {
  const t = trimmed(path);
  return t.length > 0 && t.length === rootLength(t);
}

/** The last name in `path`, by its separators; `path` itself for a root. */
export function basename(path: string): string {
  const { names } = parts(path);
  return names[names.length - 1] || path;
}

/** The folder `path` sits in, by its separators; a root (`/`, `C:\`,
 *  `\\server\share`) is its own. */
export function dirname(path: string): string {
  const t = trimmed(path);
  const root = rootLength(t);
  const cut = Math.max(t.lastIndexOf('/'), isWindowsPath(t) ? t.lastIndexOf('\\') : -1);
  return cut < root ? t.slice(0, root) : t.slice(0, cut);
}

/** `path` with the home folder shown as `~` (as a shell prints it). */
export function tildePath(path: string, home: string): string {
  // A root home would make every path `~/…`.
  const rel = home && !isRootPath(home) ? pathIn(home, path) : null;
  if (rel === null) return path;
  return rel ? `~/${rel}` : '~';
}
